import type { AttemptRecord } from "@sta/domain";

/** A run the resync hands off again (research R10). */
export interface HandOffCandidate {
  readonly scheduleId: string;
  readonly runId: string;
  /** `attemptCount + 1`: the attempt the hand-off is for. */
  readonly attempt: number;
  /** The run's `nextAttemptAt`. */
  readonly dueAt: Date;
  /** The schedule's origin correlation id, carried by resync hand-offs (research R15). */
  readonly originCorrelationId: string;
}

/** A `running` run whose current attempt outlived its timeout plus the grace (research R9). */
export interface StalledCandidate {
  readonly scheduleId: string;
  /** The run's current attempt row, still `running`. */
  readonly attempt: AttemptRecord;
}

/**
 * Read queries the recovery use cases need (003 data-model §2.2). They only find candidates;
 * every change still goes through the aggregate and `ScheduleRepository.save`.
 */
export interface ExecutionQueries {
  /**
   * `pending`/`retrying` runs of `active` schedules with `nextAttemptAt ≤ until`, ordered by run
   * id, strictly after `afterRunId` (keyset paging), at most `limit`.
   */
  findDueForHandOff(until: Date, afterRunId: string | null, limit: number): Promise<HandOffCandidate[]>;
  /**
   * `running` runs whose current attempt (`attempt_no = attempt_count`) is still `running` and
   * started before `now − (schedule timeout + graceMs)`, at most `limit`.
   */
  findStalled(now: Date, graceMs: number, limit: number): Promise<StalledCandidate[]>;
  /** Ids of `active` recurring schedules with no `pending` run, at most `limit`. */
  findActiveCronWithoutPending(limit: number): Promise<string[]>;
}

export const EXECUTION_QUERIES = Symbol("EXECUTION_QUERIES");
