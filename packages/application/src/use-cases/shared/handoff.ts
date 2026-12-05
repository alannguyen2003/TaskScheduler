import type { TaskRun } from "@sta/domain";
import type { CorrelationContext } from "../../ports/correlation-context.js";
import type { IdGenerator } from "../../ports/id-generator.js";
import type { Logger } from "../../ports/logger.js";
import type { EngineName, SchedulerPort } from "../../ports/scheduler.js";

/** What hand-off and withdrawal need; shared by the schedule (002) and execution (003) use cases. */
export interface HandoffContext {
  readonly deps: { readonly scheduler: SchedulerPort; readonly logger: Logger };
  readonly options: { readonly engine: EngineName };
  readonly scheduleId: string;
  readonly correlationId: string;
}

/**
 * Hands runs to the scheduler after the write committed (FR-006). A failure never fails the
 * request: the run stays open in PostgreSQL for the worker's resync (contract P6), and the
 * failure is logged. Callers never retry inline.
 */
export async function handOff(runs: readonly TaskRun[], context: HandoffContext): Promise<void> {
  const { deps, options, scheduleId, correlationId } = context;
  for (const run of runs) {
    const delivery = {
      runId: run.id,
      attempt: run.nextAttemptNo,
      dueAt: run.nextAttemptAt ?? run.scheduledAt,
      correlationId,
    };
    const fields = {
      scheduleId,
      runId: run.id,
      attempt: delivery.attempt,
      engine: options.engine,
      dueAt: delivery.dueAt.toISOString(),
    };
    try {
      await deps.scheduler.scheduleRun(delivery);
      deps.logger.info("schedule.handed_off", fields);
    } catch (err) {
      deps.logger.warn("schedule.handoff_failed", { ...fields, err });
    }
  }
}

/** Withdraws runs from the scheduler, best effort (FR-030, FR-033; contract P3). */
export async function withdraw(runs: readonly TaskRun[], context: HandoffContext): Promise<void> {
  const { deps, options, scheduleId } = context;
  for (const run of runs) {
    try {
      await deps.scheduler.unscheduleRun(run.id);
    } catch (err) {
      deps.logger.warn("schedule.withdraw_failed", {
        scheduleId,
        runId: run.id,
        attempt: run.nextAttemptNo,
        engine: options.engine,
        err,
      });
    }
  }
}

/** The request's correlation id; a fresh id when there is no request scope (never empty). */
export function currentCorrelationId(deps: {
  readonly correlation: CorrelationContext;
  readonly ids: IdGenerator;
}): string {
  return deps.correlation.currentId() ?? deps.ids.next();
}
