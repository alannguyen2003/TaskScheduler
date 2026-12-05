import type { AttemptRecord } from "../schedules/run-attempt.js";
import type { ScheduleChange } from "../schedules/schedule-change.js";
import type { RunError, TaskRun } from "../schedules/task-run.js";
import type { JsonValue } from "../shared/canonical-json.js";

export const MISFIRE_POLICIES = ["fire_once", "skip"] as const;
export type MisfirePolicy = (typeof MISFIRE_POLICIES)[number];

/** Global execution settings, built once by the worker from its configuration (003 data-model §1.3). */
export interface ExecutionPolicy {
  readonly misfirePolicy: MisfirePolicy;
  readonly misfireThresholdMs: number;
  readonly retryBaseDelayMs: number;
  readonly retryMaxDelayMs: number;
}

/** The next cron occurrence, computed by the use case before deciding (research R7). */
export interface NextOccurrence {
  readonly at: Date;
  readonly runId: string;
}

/** Why a delivery changed nothing (FR-008); `run_not_found` is decided by the use case. */
export type SkipReason = "schedule_not_active" | "run_not_open" | "attempt_mismatch" | "stale_delivery";

export interface BeginAttemptInput {
  readonly runId: string;
  readonly attempt: number;
  /** The due time the delivery carried; older than the run's planned time means stale. */
  readonly deliveryDueAt: Date;
  readonly now: Date;
  readonly policy: ExecutionPolicy;
  /** Required for a recurring schedule; ignored for a one-off. */
  readonly next: NextOccurrence | null;
  readonly attemptId: string;
  readonly correlationId: string;
  /** A value in [0, 1), used only to postpone a retry (FR-009). */
  readonly random: number;
}

export type BeginAttemptDecision =
  | { readonly kind: "skip"; readonly reason: SkipReason; readonly change: ScheduleChange }
  | {
      readonly kind: "postponed";
      readonly at: Date;
      readonly runningRunId: string;
      readonly change: ScheduleChange;
    }
  | {
      readonly kind: "cancelled";
      readonly reason: "OVERLAP_SKIPPED" | "MISFIRE_SKIPPED";
      /** The new pending occurrence, or null when one already existed. */
      readonly next: TaskRun | null;
      readonly change: ScheduleChange;
    }
  | {
      readonly kind: "claimed";
      readonly run: TaskRun;
      readonly attempt: AttemptRecord;
      readonly next: TaskRun | null;
      readonly change: ScheduleChange;
    };

/** What an attempt ended with, as the use case observed it. */
export type AttemptResult =
  | { readonly kind: "success"; readonly result: JsonValue }
  | { readonly kind: "failed" | "timeout" | "stalled"; readonly error: RunError };

export interface FinishAttemptInput {
  /**
   * The attempt being finished, as the caller holds it: the claim's record (`ExecuteRun`) or the
   * stored row (stall recovery). It names the run and attempt number; attempts are not part of
   * the aggregate, so the domain cannot look it up.
   */
  readonly attempt: AttemptRecord;
  readonly now: Date;
  readonly policy: ExecutionPolicy;
  /** A value in [0, 1), used for the backoff of a planned retry. */
  readonly random: number;
  readonly outcome: AttemptResult;
}

/** Stall recovery (FR-025): `finishAttempt` with outcome `stalled` and `RUN_STALLED`, decided here. */
export type RecoverStalledInput = Omit<FinishAttemptInput, "outcome">;

export type FinishDecision =
  | { readonly kind: "late"; readonly change: ScheduleChange }
  | {
      readonly kind: "finished";
      readonly run: TaskRun;
      readonly attempt: AttemptRecord;
      /** `retrying` with `held` true when the schedule is paused (FR-020). */
      readonly runStatus: "success" | "retrying" | "failed" | "cancelled";
      readonly retryAt: Date | null;
      readonly held: boolean;
      /** A one-off schedule became `completed`. */
      readonly scheduleCompleted: boolean;
      readonly change: ScheduleChange;
    };
