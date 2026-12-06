import type { AttemptOutcome, CancelReason, RunStatus, ScheduleStatus, TaskType } from "@sta/contracts";

// Plain-words labels and badge tones (data-model §6, FR-006). Colour is only a second cue: every
// badge shows its text.

export type Tone = "success" | "warning" | "destructive" | "outline" | "info";
export interface StatusLabel {
  readonly text: string;
  readonly tone: Tone;
}

const SCHEDULE_STATUS: Record<ScheduleStatus, StatusLabel> = {
  active: { text: "Active", tone: "success" },
  paused: { text: "Paused", tone: "warning" },
  cancelled: { text: "Cancelled", tone: "outline" },
  completed: { text: "Completed", tone: "info" },
};

const RUN_STATUS: Record<RunStatus, StatusLabel> = {
  pending: { text: "Pending", tone: "outline" },
  running: { text: "Running", tone: "info" },
  retrying: { text: "Retrying", tone: "warning" },
  success: { text: "Success", tone: "success" },
  failed: { text: "Failed", tone: "destructive" },
  cancelled: { text: "Cancelled", tone: "outline" },
};

const ATTEMPT_OUTCOME: Record<AttemptOutcome, StatusLabel> = {
  running: { text: "Running", tone: "info" },
  success: { text: "Success", tone: "success" },
  failed: { text: "Failed", tone: "destructive" },
  timeout: { text: "Timed out", tone: "destructive" },
  stalled: { text: "Stalled", tone: "warning" },
};

const CANCEL_REASON: Record<CancelReason, string> = {
  USER_CANCELLED: "Cancelled by the user",
  PAUSED: "Held by a pause, then replaced by the next occurrence",
  OVERLAP_SKIPPED: "Skipped: the previous run was still running",
  MISFIRE_SKIPPED: "Skipped: the system was down at the planned time",
};

const TASK_TYPE: Record<TaskType, string> = {
  FILE_READ: "File read",
  FILE_IMPORT: "File import",
  FORM_FILL: "Form fill",
  EMAIL: "Email",
};

export const scheduleStatusLabel = (status: ScheduleStatus): StatusLabel => SCHEDULE_STATUS[status];
export const runStatusLabel = (status: RunStatus): StatusLabel => RUN_STATUS[status];
export const attemptOutcomeLabel = (outcome: AttemptOutcome): StatusLabel => ATTEMPT_OUTCOME[outcome];
export const cancelReasonLabel = (reason: CancelReason): string => CANCEL_REASON[reason];
export const taskTypeLabel = (type: TaskType): string => TASK_TYPE[type];
