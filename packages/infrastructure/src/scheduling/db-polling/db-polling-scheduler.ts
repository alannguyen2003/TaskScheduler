import type {
  Clock,
  DeliveryHandler,
  IdGenerator,
  Logger,
  ScheduledDelivery,
  SchedulerEngine,
} from "@sta/application";
import { abortable } from "../../health/abortable.js";
import type { PrismaClient } from "../../persistence/prisma/prisma-client.factory.js";

export interface DbPollingSchedulerOptions {
  readonly prisma: PrismaClient;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger: Logger;
  /** Handler calls in flight at most (`WORKER_CONCURRENCY`). */
  readonly concurrency: number;
  /** `DB_POLL_INTERVAL_MS`. */
  readonly pollIntervalMs: number;
  /** `DB_LEASE_MS`: how long a claimed row is held before another consumer may take it. */
  readonly leaseMs: number;
  /** Delay before a rejected delivery is offered again (research R2). */
  readonly redeliveryDelayMs?: number;
}

interface ClaimedRow {
  readonly id: string;
  readonly runId: string;
  readonly attemptNo: number;
  readonly dueAt: Date;
  readonly correlationId: string;
}

const ENGINE = "db" as const;

/**
 * The database-polling engine (research R12) over `scheduler_jobs`. The table holds only
 * rebuildable state (FR-004): resync can recreate every row. Claims use `FOR UPDATE SKIP LOCKED`
 * and a lease, so two consumers never take the same row while its lease runs (E6); a crashed
 * consumer's rows come back when their lease ends (E7). Times come from the injected `Clock`.
 */
export class DbPollingScheduler implements SchedulerEngine {
  readonly name = ENGINE;
  readonly #consumerId: string;
  readonly #inFlight = new Set<Promise<void>>();
  #handler: DeliveryHandler | undefined;
  #running = false;
  #sleep: AbortController | undefined;
  #loop: Promise<void> | undefined;

  constructor(private readonly options: DbPollingSchedulerOptions) {
    this.#consumerId = options.ids.next();
  }

  // ---- producer half (002 contract P1–P6) ---------------------------------------------------------

  /** Upsert per (run, attempt). A row leased by a consumer right now is left alone. */
  async scheduleRun(delivery: ScheduledDelivery): Promise<void> {
    const now = this.options.clock.now();
    await this.options.prisma.$executeRaw`
      INSERT INTO scheduler_jobs (id, run_id, attempt_no, due_at, correlation_id, created_at, updated_at)
      VALUES (${this.options.ids.next()}::uuid, ${delivery.runId}, ${delivery.attempt}, ${delivery.dueAt},
              ${delivery.correlationId}, ${now}, ${now})
      ON CONFLICT (run_id, attempt_no) DO UPDATE
        SET due_at = EXCLUDED.due_at, correlation_id = EXCLUDED.correlation_id,
            locked_by = NULL, locked_until = NULL, updated_at = EXCLUDED.updated_at
        WHERE scheduler_jobs.locked_until IS NULL OR scheduler_jobs.locked_until < ${now}`;
  }

  /** Withdraws every attempt of the run that no consumer holds right now. */
  async unscheduleRun(runId: string): Promise<void> {
    const now = this.options.clock.now();
    await this.options.prisma.$executeRaw`
      DELETE FROM scheduler_jobs
      WHERE run_id = ${runId} AND (locked_until IS NULL OR locked_until < ${now})`;
  }

  // ---- consumer half (003 contract E1–E13) --------------------------------------------------------

  start(handler: DeliveryHandler): Promise<void> {
    if (this.#running) return Promise.resolve();
    this.#handler = handler;
    this.#running = true;
    this.#loop = this.#poll();
    return Promise.resolve();
  }

  async stop(options: { readonly drainMs: number }): Promise<void> {
    this.#running = false;
    this.#sleep?.abort();
    const timer = new AbortController();
    // A claim already under way gives its rows back (see #claim), so wait for the loop first.
    const idle = (async () => {
      await this.#loop;
      await Promise.allSettled([...this.#inFlight]);
      return true;
    })();
    const drained = await Promise.race([
      idle,
      this.options.clock.delay(options.drainMs, timer.signal).then(
        () => false,
        () => false,
      ),
    ]);
    timer.abort();
    this.options.logger.info("engine.stopped", { engine: ENGINE, drained, abandoned: this.#inFlight.size });
  }

  /**
   * Stops polling at once without draining or releasing anything: the rows it holds keep their
   * lease and come back when it ends. Used to simulate a crash (contract E7).
   */
  abandon(): void {
    this.#running = false;
    this.#sleep?.abort();
  }

  async check(signal: AbortSignal): Promise<void> {
    await abortable(this.options.prisma.$queryRaw`SELECT 1`, signal);
  }

  async #poll(): Promise<void> {
    while (this.#running) {
      let full = false;
      try {
        const free = this.options.concurrency - this.#inFlight.size;
        if (free > 0) {
          const rows = await this.#claim(free);
          for (const row of rows) this.#dispatch(row);
          full = rows.length === free;
        }
      } catch (err) {
        this.options.logger.warn("engine.error", { engine: ENGINE, err });
      }
      if (this.#running && !full) await this.#pause(this.options.pollIntervalMs);
    }
  }

  async #claim(limit: number): Promise<ClaimedRow[]> {
    const now = this.options.clock.now();
    const leaseEnd = new Date(now.getTime() + this.options.leaseMs);
    const rows = await this.options.prisma.$queryRaw<ClaimedRow[]>`
      UPDATE scheduler_jobs AS j
      SET locked_by = ${this.#consumerId}, locked_until = ${leaseEnd}, updated_at = ${now}
      FROM (
        SELECT id FROM scheduler_jobs
        WHERE due_at <= ${now} AND (locked_until IS NULL OR locked_until < ${now})
        ORDER BY due_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      ) AS picked
      WHERE j.id = picked.id
      RETURNING j.id, j.run_id AS "runId", j.attempt_no AS "attemptNo", j.due_at AS "dueAt",
                j.correlation_id AS "correlationId"`;
    if (this.#running) return rows;
    // Stopped while claiming: give the rows back at once instead of running them.
    for (const row of rows) await this.#release(row, now);
    return [];
  }

  #dispatch(row: ClaimedRow): void {
    const handler = this.#handler;
    if (!handler) return;
    const delivery: ScheduledDelivery = {
      runId: row.runId,
      attempt: row.attemptNo,
      dueAt: row.dueAt,
      correlationId: row.correlationId,
    };
    const work = Promise.resolve()
      .then(() => handler(delivery))
      .then(
        () => this.#complete(row),
        (err: unknown) => this.#redeliverLater(row, err),
      )
      .catch((err: unknown) => {
        // Bookkeeping failed (database down): the lease expires and the row comes back (E13).
        this.options.logger.warn("engine.error", { engine: ENGINE, err });
      })
      .finally(() => {
        this.#inFlight.delete(work);
        // A slot freed up: poll now rather than at the next interval.
        this.#sleep?.abort();
      });
    this.#inFlight.add(work);
  }

  async #complete(row: ClaimedRow): Promise<void> {
    await this.options.prisma.$executeRaw`
      DELETE FROM scheduler_jobs WHERE id = ${row.id}::uuid AND locked_by = ${this.#consumerId}`;
  }

  async #redeliverLater(row: ClaimedRow, err: unknown): Promise<void> {
    this.options.logger.warn("engine.redelivery_scheduled", {
      scheduleId: null,
      runId: row.runId,
      attempt: row.attemptNo,
      engine: ENGINE,
      err,
    });
    const now = this.options.clock.now();
    const dueAt = new Date(now.getTime() + (this.options.redeliveryDelayMs ?? 5000));
    await this.options.prisma.$executeRaw`
      UPDATE scheduler_jobs
      SET locked_by = NULL, locked_until = NULL, due_at = ${dueAt}, updated_at = ${now}
      WHERE id = ${row.id}::uuid AND locked_by = ${this.#consumerId}`;
  }

  async #release(row: ClaimedRow, now: Date): Promise<void> {
    await this.options.prisma.$executeRaw`
      UPDATE scheduler_jobs SET locked_by = NULL, locked_until = NULL, updated_at = ${now}
      WHERE id = ${row.id}::uuid AND locked_by = ${this.#consumerId}`;
  }

  /** Sleeps on the clock; `stop`, `abandon` or a freed slot wakes it early. */
  async #pause(ms: number): Promise<void> {
    const sleep = new AbortController();
    this.#sleep = sleep;
    await this.options.clock.delay(ms, sleep.signal).catch(() => undefined);
    if (this.#sleep === sleep) this.#sleep = undefined;
  }
}
