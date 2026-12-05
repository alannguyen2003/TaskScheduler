import type { AttemptRecord } from "./run-attempt.js";
import type { TaskRun } from "./task-run.js";

/**
 * What a decision changed, for the repository and the scheduler hand-off (002 data-model §1.2,
 * 003 data-model §1.4). Runs and attempts are persisted in one transaction; `toHandOff` and
 * `toWithdraw` are sent to the `SchedulerPort` only after that transaction commits. The attempt
 * lists are optional so that 002's lifecycle changes keep their shape; absent means empty.
 */
export interface ScheduleChange {
  readonly updatedRuns: readonly TaskRun[];
  readonly newRuns: readonly TaskRun[];
  readonly toHandOff: readonly TaskRun[];
  readonly toWithdraw: readonly TaskRun[];
  /** Attempts to insert (a claim). */
  readonly newAttempts?: readonly AttemptRecord[];
  /** Attempts to update with their outcome, finish time and error. */
  readonly finishedAttempts?: readonly AttemptRecord[];
}

export const ScheduleChange = {
  /** A change with every list present, defaulting to empty. */
  of(partial: Partial<ScheduleChange>): Required<ScheduleChange> {
    return {
      updatedRuns: partial.updatedRuns ?? [],
      newRuns: partial.newRuns ?? [],
      toHandOff: partial.toHandOff ?? [],
      toWithdraw: partial.toWithdraw ?? [],
      newAttempts: partial.newAttempts ?? [],
      finishedAttempts: partial.finishedAttempts ?? [],
    };
  },

  /** True when there is nothing to save or send; such a change is never saved. */
  isEmpty(change: ScheduleChange): boolean {
    return (
      change.updatedRuns.length === 0 &&
      change.newRuns.length === 0 &&
      change.toHandOff.length === 0 &&
      change.toWithdraw.length === 0 &&
      (change.newAttempts?.length ?? 0) === 0 &&
      (change.finishedAttempts?.length ?? 0) === 0
    );
  },
};
