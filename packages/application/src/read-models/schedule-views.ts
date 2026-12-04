import type {
  AttemptOutcome,
  CancelReason,
  JsonObject,
  JsonValue,
  RunError,
  RunStatus,
  ScheduleStatus,
  TaskType,
} from "@sta/domain";

// Read models (data-model §2.3): plain objects built by `ScheduleQueries`, never entities.
// `nextRunAt` and `lastRun` are derived when read, never stored (research R7).

export type TimingView =
  | { readonly kind: "once"; readonly scheduleAt: Date }
  | { readonly kind: "cron"; readonly cronExpr: string; readonly timezone: string };

export interface LastRunView {
  readonly id: string;
  readonly status: RunStatus;
  readonly scheduledAt: Date;
  /** The latest attempt's finish time; for a cancelled run without attempts, its update time. */
  readonly finishedAt: Date | null;
}

export interface ScheduleSummary {
  readonly id: string;
  readonly type: TaskType;
  readonly status: ScheduleStatus;
  readonly timing: TimingView;
  readonly source: string | null;
  readonly idempotencyKey: string | null;
  readonly maxAttempts: number;
  readonly timeoutMs: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** While `active`: the earliest `nextAttemptAt` of its open runs. Otherwise `null`. */
  readonly nextRunAt: Date | null;
  /** The latest run by `(scheduledAt, id)` that is neither `pending` nor `retrying`. */
  readonly lastRun: LastRunView | null;
}

export interface RunSummary {
  readonly id: string;
  readonly scheduledAt: Date;
  readonly nextAttemptAt: Date | null;
  readonly status: RunStatus;
  readonly attemptCount: number;
  readonly result: JsonValue | null;
  readonly lastError: RunError | null;
  readonly cancelReason: CancelReason | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface AttemptView {
  readonly attemptNo: number;
  readonly dueAt: Date;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly lagMs: number | null;
  readonly outcome: AttemptOutcome;
  readonly errorCode: string | null;
  readonly correlationId: string;
}

export interface RunView extends RunSummary {
  /** Ordered by `attemptNo` ascending. */
  readonly attempts: readonly AttemptView[];
}

export interface ScheduleDetail extends ScheduleSummary {
  readonly payload: JsonObject;
  /** At most 5, most recent planned time first. */
  readonly latestRuns: readonly RunSummary[];
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/** A detail without its payload and runs: the answer of create, push and lifecycle commands. */
export function toSummary(detail: ScheduleDetail): ScheduleSummary {
  const { payload: _payload, latestRuns: _latestRuns, ...summary } = detail;
  return summary;
}
