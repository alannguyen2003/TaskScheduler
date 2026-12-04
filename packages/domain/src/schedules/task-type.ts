export const TASK_TYPES = ["FILE_READ", "FILE_IMPORT", "FORM_FILL", "EMAIL"] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export function isTaskType(value: unknown): value is TaskType {
  return typeof value === "string" && (TASK_TYPES as readonly string[]).includes(value);
}

export const SCHEDULE_STATUSES = ["active", "paused", "cancelled", "completed"] as const;
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];

export const RUN_STATUSES = ["pending", "running", "retrying", "success", "failed", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Runs that are planned but not executing or finished: the ones lifecycle commands act on. */
export const OPEN_RUN_STATUSES = ["pending", "retrying"] as const satisfies readonly RunStatus[];
export type OpenRunStatus = (typeof OPEN_RUN_STATUSES)[number];

export function isOpenRunStatus(status: RunStatus): status is OpenRunStatus {
  return status === "pending" || status === "retrying";
}

/** 002 writes only `USER_CANCELLED` and `PAUSED`; the others come from feature 003. */
export const CANCEL_REASONS = ["USER_CANCELLED", "PAUSED", "OVERLAP_SKIPPED", "MISFIRE_SKIPPED"] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];
