import type { Clock, DeliveryHandler, Logger, ScheduledDelivery, SchedulerEngine } from "@sta/application";
import { DelayedError, Queue, Worker, type Job } from "bullmq";
import type { Redis } from "ioredis";
import { abortable } from "../../health/abortable.js";
import { createQueueConnection, createWorkerConnection } from "./bullmq-connections.js";

export interface BullMqSchedulerOptions {
  readonly redisUrl: string;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Handler calls in flight at most (`WORKER_CONCURRENCY`). Unused by a producer-only engine. */
  readonly concurrency: number;
  /** Redis key prefix. Tests give each store its own; production uses BullMQ's default. */
  readonly prefix?: string;
  /** How long a job lock lasts without renewal (BullMQ default 30 s). Tests shorten it (E7). */
  readonly lockDurationMs?: number;
  /** How often stalled jobs are looked for (BullMQ default 30 s). Tests shorten it (E7). */
  readonly stalledIntervalMs?: number;
  /** Delay before a rejected delivery is offered again (research R2). */
  readonly redeliveryDelayMs?: number;
  readonly connectTimeoutMs?: number;
}

interface RunJobData {
  readonly runId: string;
  readonly attempt: number;
  /** ISO-8601, UTC. */
  readonly dueAt: string;
  readonly correlationId: string;
}

const ENGINE = "bullmq" as const;
export const TASK_RUNS_QUEUE = "task-runs";
const JOB_NAME = "run";
/** 002's `MAX_ATTEMPTS_RANGE` caps attempts at 10, so a run has at most ten job ids. */
const MAX_ATTEMPTS = 10;
const DEFAULT_REDELIVERY_DELAY_MS = 5000;
/** How soon the worker's fetch loop retries after a Redis error (BullMQ default 15 s; FR-036). */
const RUN_RETRY_DELAY_MS = 1000;
/** `stop` returns within `drainMs` + this, even if Redis does not answer (E9). */
const FORCE_CLOSE_LIMIT_MS = 800;
/** The same connection error is logged at most once per this window during an outage. */
const ERROR_LOG_WINDOW_MS = 10_000;

/** No `:` in job ids (BullMQ reserves it in keys). */
export const jobIdOf = (runId: string, attempt: number): string => `${runId}-a${attempt}`;

/**
 * The BullMQ engine (research R11). One delayed job per `(run, attempt)`; BullMQ's own retries,
 * repeat jobs and schedulers are never used (Constitution IV): `attempts: 1`, and a rejected
 * handler is re-delayed by hand, the same rule as the DB engine (R2). Redis holds only
 * rebuildable state: resync recreates every job (FR-004).
 */
export class BullMqScheduler implements SchedulerEngine {
  readonly name = ENGINE;
  readonly #inFlight = new Set<Promise<void>>();
  readonly #lastErrorAt = new Map<string, number>();
  #producer: { readonly connection: Redis; readonly queue: Queue<RunJobData> } | undefined;
  #workerConnection: Redis | undefined;
  #worker: Worker<RunJobData> | undefined;
  #stopping = false;

  constructor(private readonly options: BullMqSchedulerOptions) {}

  /** BullMQ connects a `Queue` as soon as it is built, so build it on first use (lazy, T054). */
  get #queue(): Queue<RunJobData> {
    return this.#producerParts().queue;
  }

  #producerParts(): { readonly connection: Redis; readonly queue: Queue<RunJobData> } {
    if (this.#producer) return this.#producer;
    const connection = createQueueConnection({
      redisUrl: this.options.redisUrl,
      ...(this.options.connectTimeoutMs ? { connectTimeoutMs: this.options.connectTimeoutMs } : {}),
      onError: (err) => this.#logError(err),
    });
    const queue = new Queue<RunJobData>(TASK_RUNS_QUEUE, {
      connection,
      ...(this.options.prefix ? { prefix: this.options.prefix } : {}),
    });
    queue.on("error", (err) => this.#logError(err));
    this.#producer = { connection, queue };
    return this.#producer;
  }

  // ---- producer half (002 contract P1–P6) ---------------------------------------------------------

  /**
   * Upsert per `(run, attempt)`. A waiting or delayed job with the same due time is kept; with a
   * different one it is removed and added again. An active job (in flight) is left alone.
   */
  async scheduleRun(delivery: ScheduledDelivery): Promise<void> {
    const jobId = jobIdOf(delivery.runId, delivery.attempt);
    const dueAt = delivery.dueAt.toISOString();
    const existing = await this.#queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === "active") return;
      const pending = state !== "completed" && state !== "failed" && state !== "unknown";
      if (pending && existing.data.dueAt === dueAt) return;
      const gone = await this.#remove(existing);
      if (!gone) return;
    }
    await this.#queue.add(
      JOB_NAME,
      { runId: delivery.runId, attempt: delivery.attempt, dueAt, correlationId: delivery.correlationId },
      {
        jobId,
        delay: Math.max(0, delivery.dueAt.getTime() - this.options.clock.now().getTime()),
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }

  /** Withdraws every attempt of the run; a job in flight right now is left alone (P3). */
  async unscheduleRun(runId: string): Promise<void> {
    const attempts = Array.from({ length: MAX_ATTEMPTS }, (_, i) => i + 1);
    await Promise.all(
      attempts.map(async (attempt) => {
        const job = await this.#queue.getJob(jobIdOf(runId, attempt));
        if (job) await this.#remove(job);
      }),
    );
  }

  // ---- consumer half (003 contract E1–E13) --------------------------------------------------------

  start(handler: DeliveryHandler): Promise<void> {
    if (this.#worker) return Promise.resolve();
    this.#stopping = false;
    this.#workerConnection = createWorkerConnection({
      redisUrl: this.options.redisUrl,
      ...(this.options.connectTimeoutMs ? { connectTimeoutMs: this.options.connectTimeoutMs } : {}),
      onError: (err) => this.#logError(err),
    });
    const worker = new Worker<RunJobData>(
      TASK_RUNS_QUEUE,
      (job, token) => this.#process(job, token, handler),
      {
        connection: this.#workerConnection,
        autorun: false,
        concurrency: this.options.concurrency,
        runRetryDelay: RUN_RETRY_DELAY_MS,
        ...(this.options.prefix ? { prefix: this.options.prefix } : {}),
        ...(this.options.lockDurationMs ? { lockDuration: this.options.lockDurationMs } : {}),
        ...(this.options.stalledIntervalMs ? { stalledInterval: this.options.stalledIntervalMs } : {}),
      },
    );
    worker.on("error", (err) => this.#logError(err));
    this.#worker = worker;
    // `run()` settles only when the worker closes; its failures are reported, never thrown (E13).
    worker.run().catch((err: unknown) => this.#logError(err));
    return Promise.resolve();
  }

  /**
   * Stops intake at once, waits for in-flight handlers up to `drainMs`, then closes without
   * waiting further. Jobs cut off keep their lock until it expires, and are then re-delivered
   * by the next consumer's stall check (FR-030).
   */
  async stop(options: { readonly drainMs: number }): Promise<void> {
    const worker = this.#worker;
    if (!worker) return;
    this.#stopping = true;
    await worker.pause(true).catch((err: unknown) => this.#logError(err));

    const drained = await this.#settleWithin(
      Promise.allSettled([...this.#inFlight]).then(() => true),
      options.drainMs,
      false,
    );
    const abandoned = this.#inFlight.size;
    await this.#forceClose(worker);
    this.options.logger.info("engine.stopped", { engine: ENGINE, drained, abandoned });
  }

  /** Drops the consumer without draining or releasing anything. Simulates a crash (contract E7). */
  async abandon(): Promise<void> {
    const worker = this.#worker;
    if (!worker) return;
    this.#stopping = true;
    await this.#forceClose(worker);
  }

  /** Closes the producer connection too. The engine cannot be used afterwards. */
  async close(): Promise<void> {
    await this.abandon();
    const producer = this.#producer;
    if (!producer) return;
    this.#producer = undefined;
    await this.#settleWithin(producer.queue.close(), FORCE_CLOSE_LIMIT_MS, undefined).catch(() => undefined);
    producer.connection.disconnect();
  }

  /**
   * Redis `PING` on the producer connection (FR-035). The queue connects that client itself, so
   * wait for it to be ready first (bounded by the signal); a ping before then fails spuriously.
   */
  async check(signal: AbortSignal): Promise<void> {
    const { connection, queue } = this.#producerParts();
    await abortable(queue.waitUntilReady(), signal);
    await abortable(connection.ping(), signal);
  }

  // ---- internals ------------------------------------------------------------------------------------

  async #process(job: Job<RunJobData>, token: string | undefined, handler: DeliveryHandler): Promise<void> {
    if (this.#stopping) {
      // Fetched just as intake stopped: give it back for the next consumer, untouched.
      await job.moveToDelayed(this.options.clock.now().getTime(), token);
      throw new DelayedError();
    }
    const delivery: ScheduledDelivery = {
      runId: job.data.runId,
      attempt: job.data.attempt,
      dueAt: new Date(job.data.dueAt),
      correlationId: job.data.correlationId,
    };
    const work = Promise.resolve().then(() => handler(delivery));
    const tracked = work.then(
      () => undefined,
      () => undefined,
    );
    this.#inFlight.add(tracked);
    try {
      await work;
    } catch (err) {
      this.options.logger.warn("engine.redelivery_scheduled", {
        scheduleId: null,
        runId: delivery.runId,
        attempt: delivery.attempt,
        engine: ENGINE,
        err,
      });
      const redeliverAt =
        this.options.clock.now().getTime() + (this.options.redeliveryDelayMs ?? DEFAULT_REDELIVERY_DELAY_MS);
      await job.moveToDelayed(redeliverAt, token);
      throw new DelayedError();
    } finally {
      this.#inFlight.delete(tracked);
    }
  }

  /** Removes a job; `false` if it is locked by a consumer right now (in flight), which is left alone. */
  async #remove(job: Job<RunJobData>): Promise<boolean> {
    try {
      await job.remove();
      return true;
    } catch (err) {
      if ((await job.getState()) === "active") return false;
      throw err;
    }
  }

  async #forceClose(worker: Worker<RunJobData>): Promise<void> {
    this.#worker = undefined;
    await this.#settleWithin(worker.close(true), FORCE_CLOSE_LIMIT_MS, undefined).catch((err: unknown) =>
      this.#logError(err),
    );
    this.#workerConnection?.disconnect();
    this.#workerConnection = undefined;
  }

  /** Settles with `work`, or with `fallback` once `ms` have passed. */
  async #settleWithin<T, F>(work: Promise<T>, ms: number, fallback: F): Promise<T | F> {
    const timer = new AbortController();
    try {
      return await Promise.race([
        work,
        this.options.clock.delay(ms, timer.signal).then(
          () => fallback,
          () => fallback,
        ),
      ]);
    } finally {
      timer.abort();
    }
  }

  #logError(err: unknown): void {
    const key = err instanceof Error ? err.message : String(err);
    const now = this.options.clock.now().getTime();
    const last = this.#lastErrorAt.get(key);
    if (last !== undefined && now - last < ERROR_LOG_WINDOW_MS) return;
    this.#lastErrorAt.set(key, now);
    this.options.logger.warn("engine.error", { engine: ENGINE, err });
  }
}
