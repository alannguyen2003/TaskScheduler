import type { EngineName, Logger, ScheduledDelivery, SchedulerPort } from "@sta/application";

export interface LogOnlySchedulerOptions {
  readonly logger: Logger;
  /** The configured `SCHEDULER_ENGINE`, carried on every record (Constitution VI). */
  readonly engine: EngineName;
}

/**
 * `SchedulerPort` for feature 002, wired for both `SCHEDULER_ENGINE` values until feature 003
 * brings real engines (research R5). It only logs: runs stay `pending` in PostgreSQL, and 003's
 * startup resync hands them off. Keeps no state, so contract obligations P1, P2 and P4 hold.
 */
export class LogOnlyScheduler implements SchedulerPort {
  constructor(private readonly options: LogOnlySchedulerOptions) {}

  scheduleRun(delivery: ScheduledDelivery): Promise<void> {
    this.options.logger.debug("scheduler.run_scheduled", {
      runId: delivery.runId,
      attempt: delivery.attempt,
      engine: this.options.engine,
      dueAt: delivery.dueAt.toISOString(),
    });
    return Promise.resolve();
  }

  unscheduleRun(runId: string): Promise<void> {
    // `attempt: null`: a withdrawal covers every attempt of the run (contract P2).
    this.options.logger.debug("scheduler.run_unscheduled", {
      runId,
      attempt: null,
      engine: this.options.engine,
    });
    return Promise.resolve();
  }
}
