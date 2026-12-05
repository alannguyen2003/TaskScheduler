import { ScheduleChange, type NextOccurrence, type Schedule } from "@sta/domain";
import type { ExecutionQueries, HandOffCandidate } from "../../ports/execution-queries.js";
import type { LogFields } from "../../ports/logger.js";
import { saveWithRetry } from "../shared/save-with-retry.js";
import type { ExecutionDeps, ExecutionOptions } from "./execution-deps.js";

export type ResyncDeps = Pick<
  ExecutionDeps,
  "repository" | "scheduler" | "cron" | "clock" | "ids" | "logger"
> & {
  readonly queries: ExecutionQueries;
};

export interface ResyncOptions extends ExecutionOptions {
  /** How far ahead open runs are handed off: `2 × RESYNC_INTERVAL_MS` (research R10). */
  readonly lookaheadMs: number;
}

export type ResyncTrigger = "startup" | "periodic";

export interface ResyncResult {
  readonly handedOff: number;
  readonly repaired: number;
}

/** Page size of both resync queries (research R10). */
export const RESYNC_PAGE_SIZE = 500;

/**
 * Resync (research R10, FR-027–FR-029), one pass:
 * 1. hands off again every `pending`/`retrying` run of an active schedule due within the
 *    lookahead, paged by run id, under the schedule's origin correlation id. Hand-offs are
 *    idempotent (contract P1), so a delivery that already exists is never duplicated;
 * 2. repairs active recurring schedules that have no `pending` run: plans the next occurrence
 *    through the aggregate (`ensureNextOccurrence`, version-guarded) and hands it off.
 * One failed hand-off or repair is logged and the pass goes on. A pass never rejects: a failed
 * query is logged as `resync.failed`.
 */
export class ResyncScheduler {
  constructor(
    private readonly deps: ResyncDeps,
    private readonly options: ResyncOptions,
  ) {}

  async execute(trigger: ResyncTrigger): Promise<ResyncResult> {
    const { clock, logger } = this.deps;
    const startedAt = clock.now();
    const base: LogFields = { engine: this.options.engine, trigger };
    try {
      const handedOff = await this.#handOffDue(new Date(startedAt.getTime() + this.options.lookaheadMs));
      const repair = await this.#repair(base);
      const result = { handedOff: handedOff + repair.handedOff, repaired: repair.repaired };
      logger.info("resync.completed", {
        ...base,
        ...result,
        durationMs: clock.now().getTime() - startedAt.getTime(),
      });
      return result;
    } catch (err) {
      logger.error("resync.failed", { ...base, err });
      return { handedOff: 0, repaired: 0 };
    }
  }

  async #handOffDue(horizon: Date): Promise<number> {
    let handedOff = 0;
    let after: string | null = null;
    for (;;) {
      const page: HandOffCandidate[] = await this.deps.queries.findDueForHandOff(
        horizon,
        after,
        RESYNC_PAGE_SIZE,
      );
      for (const candidate of page) {
        if (await this.#handOffOne(candidate)) handedOff += 1;
      }
      const last = page.at(-1);
      if (!last || page.length < RESYNC_PAGE_SIZE) return handedOff;
      after = last.runId;
    }
  }

  async #handOffOne(candidate: HandOffCandidate): Promise<boolean> {
    const { scheduleId, runId, attempt, dueAt, originCorrelationId } = candidate;
    const fields = { scheduleId, runId, attempt, engine: this.options.engine, dueAt: dueAt.toISOString() };
    try {
      await this.deps.scheduler.scheduleRun({ runId, attempt, dueAt, correlationId: originCorrelationId });
      this.deps.logger.debug("schedule.handed_off", fields);
      return true;
    } catch (err) {
      this.deps.logger.warn("schedule.handoff_failed", { ...fields, err });
      return false;
    }
  }

  async #repair(base: LogFields): Promise<ResyncResult> {
    const ids = await this.deps.queries.findActiveCronWithoutPending(RESYNC_PAGE_SIZE);
    let repaired = 0;
    let handedOff = 0;
    for (const scheduleId of ids) {
      try {
        const saved = await saveWithRetry({
          repository: this.deps.repository,
          load: () => this.deps.repository.findById(scheduleId),
          decide: (schedule) => {
            const now = this.deps.clock.now();
            const next = this.#nextOccurrence(schedule, now);
            return { change: next ? schedule.ensureNextOccurrence({ now, next }) : ScheduleChange.of({}) };
          },
        });
        const run = saved?.saved ? saved.decision.change.newRuns[0] : undefined;
        if (!saved || !run) continue;
        repaired += 1;
        this.deps.logger.info("run.next_materialized", {
          scheduleId,
          runId: run.id,
          attempt: 1,
          engine: this.options.engine,
          originCorrelationId: saved.schedule.originCorrelationId,
          nextRunId: run.id,
          nextRunAt: run.scheduledAt.toISOString(),
          trigger: "repair",
        });
        const handed = await this.#handOffOne({
          scheduleId,
          runId: run.id,
          attempt: run.nextAttemptNo,
          dueAt: run.nextAttemptAt ?? run.scheduledAt,
          originCorrelationId: saved.schedule.originCorrelationId,
        });
        if (handed) handedOff += 1;
      } catch (err) {
        this.deps.logger.warn("resync.failed", { ...base, scheduleId, err });
      }
    }
    return { repaired, handedOff };
  }

  /** The first cron time strictly after `max(now, latest live run)`, with a fresh run id. */
  #nextOccurrence(schedule: Schedule, now: Date): NextOccurrence | null {
    const { timing } = schedule;
    if (timing.kind !== "cron") return null;
    const latest = Math.max(now.getTime(), ...schedule.liveRuns.map((run) => run.scheduledAt.getTime()));
    const at = this.deps.cron.nextAfter(timing.expr, timing.timezone, new Date(latest));
    return at ? { at, runId: this.deps.ids.next() } : null;
  }
}
