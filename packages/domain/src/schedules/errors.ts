import { DomainError, type ErrorDetail } from "../errors/domain-error.js";

/** Messages never repeat more than 64 characters of a received value (task-payloads.md). */
const MAX_ECHO = 64;

export function clip(value: string): string {
  return value.length > MAX_ECHO ? `${value.slice(0, MAX_ECHO)}…` : value;
}

/** One or more payload or request rules were violated; `details` lists every one (FR-009). */
export class InvalidPayloadError extends DomainError {
  readonly code = "VALIDATION_ERROR";

  constructor(details: readonly ErrorDetail[]) {
    super("Request validation failed", { details });
  }
}

export class UnsupportedTaskTypeError extends DomainError {
  readonly code = "UNSUPPORTED_TASK_TYPE";

  constructor(type: string) {
    super("Unsupported task type", { details: [{ path: "type", message: clip(type) }] });
  }
}

export type CronExpressionProblem = "syntax" | "no future occurrence";

export class InvalidCronExpressionError extends DomainError {
  readonly code = "INVALID_CRON_EXPRESSION";

  constructor(problem: CronExpressionProblem) {
    super("Invalid cron expression", { details: [{ path: "cronExpr", message: problem }] });
  }
}

export class ScheduleInPastError extends DomainError {
  readonly code = "SCHEDULE_IN_PAST";

  constructor(now: Date) {
    super("The one-off time must be in the future", {
      details: [{ path: "scheduleAt", message: `must be after ${now.toISOString()}` }],
    });
  }
}

export class ScheduleNotFoundError extends DomainError {
  readonly code = "SCHEDULE_NOT_FOUND";

  constructor(id: string) {
    super(`Schedule ${clip(id)} not found`);
  }
}

export type LifecycleAction =
  | "pause"
  | "resume"
  | "cancel"
  | "dueNow"
  // 003: run and attempt execution transitions (data-model §1.1, §1.5).
  | "start"
  | "succeed"
  | "scheduleRetry"
  | "fail"
  | "postpone"
  | "finish";

/** An action that the current status does not allow (FR-034); nothing was changed. */
export class InvalidStateTransitionError extends DomainError {
  readonly code = "INVALID_STATE_TRANSITION";

  constructor(
    readonly from: string,
    readonly action: LifecycleAction,
  ) {
    super(`Cannot ${action} from status ${from}`, {
      details: [
        { path: "status", message: from },
        { path: "action", message: action },
      ],
    });
  }
}

export class IdempotencyKeyConflictError extends DomainError {
  readonly code = "IDEMPOTENCY_KEY_CONFLICT";

  constructor() {
    super("The idempotency key is already bound to a different request", {
      details: [{ path: "idempotencyKey", message: "already used for a different request" }],
    });
  }
}
