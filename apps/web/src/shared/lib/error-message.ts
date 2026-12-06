import { ApiError } from "@/services/api-error";

/** What every displayed error shows (FR-004): plain words, the code and the correlation id. */
export interface DescribedError {
  readonly message: string;
  readonly code: string;
  readonly correlationId: string | undefined;
}

const MESSAGES: Record<string, string> = {
  NETWORK_ERROR: "Cannot reach the system",
  UNKNOWN_ERROR: "The system gave an unexpected answer",
  INTERNAL_ERROR: "The system hit an unexpected error",
  SERVICE_UNAVAILABLE: "The system is not ready",
  SCHEDULE_NOT_FOUND: "Schedule not found",
  IDEMPOTENCY_KEY_CONFLICT:
    "This form was already submitted with different input. Start a new form to create another schedule",
  SCHEDULE_IN_PAST: "The time must be in the future",
  PAYLOAD_TOO_LARGE: "The request is too large",
  UNSUPPORTED_FILE_TYPE: "This file type is not accepted (.csv, .json or .txt only)",
};

function stateTransitionMessage(error: ApiError): string {
  const status = error.details?.find((detail) => detail.path === "status")?.message;
  switch (status) {
    case "cancelled":
      return "This schedule is already cancelled";
    case "completed":
      return "This schedule has already completed";
    case "paused":
      return "This schedule is already paused";
    case "active":
      return "This schedule is already active";
    default:
      return "This action is not allowed in the schedule's current state";
  }
}

/** Plain words for an error. Never a stack trace or a raw body (SC-009). */
export function describeError(error: unknown): DescribedError {
  if (!(error instanceof ApiError)) {
    return {
      message: "Something went wrong in the dashboard",
      code: "UNKNOWN_ERROR",
      correlationId: undefined,
    };
  }
  const message =
    error.code === "INVALID_STATE_TRANSITION"
      ? stateTransitionMessage(error)
      : (MESSAGES[error.code] ?? error.message);
  return { message, code: error.code, correlationId: error.correlationId };
}
