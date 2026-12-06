import { clipErrorMessage, TaskError } from "./task-error.js";

/**
 * The run-level error catalogue (spec FR-005, research R3): every code a task attempt can end
 * with, and whether it is retryable. 003's system codes (`TASK_TIMEOUT`, `RUN_STALLED`,
 * `EXECUTOR_ERROR`) are part of it. A result over 64 KB is the one permanent `EXECUTOR_ERROR`;
 * `runExecutorWithTimeout` builds that one itself (003 contract X1).
 */
export const TASK_ERROR_CODES = Object.freeze({
  FILE_NOT_FOUND: false,
  FILE_ACCESS_DENIED: false,
  FILE_TOO_LARGE: false,
  PARSE_ERROR: false,
  TEMPLATE_FIELD_MISSING: false,
  TEMPLATE_FIELD_INVALID: false,
  MAIL_SEND_FAILED: true,
  MAIL_REJECTED: false,
  EXECUTOR_ERROR: true,
  TASK_TIMEOUT: true,
  RUN_STALLED: true,
} as const);
export type TaskErrorCode = keyof typeof TASK_ERROR_CODES;

/** A `TaskError` whose retryable flag comes from the catalogue, so no caller can set it wrongly. */
export function taskError(code: TaskErrorCode, message: string): TaskError {
  return new TaskError(code, clipErrorMessage(message), TASK_ERROR_CODES[code]);
}

/**
 * The only way executors build their errors. Each builder takes only what FR-006 allows in a
 * message: a relative path or upload reference, field keys, a row number, counts and fixed
 * reasons. Never file content, form values, addresses or bodies.
 */
export const TaskErrors = Object.freeze({
  fileNotFound: (ref: string) => taskError("FILE_NOT_FOUND", `File not found: ${ref}`),

  fileAccessDenied: (ref: string) => taskError("FILE_ACCESS_DENIED", `File access denied: ${ref}`),

  fileTooLarge: (ref: string, maxBytes: number) =>
    taskError("FILE_TOO_LARGE", `File too large: ${ref} (limit ${maxBytes} bytes)`),

  /** `reason` is a fixed text chosen by the parser, never a library message (research R7). */
  parseError: (ref: string, row: number | null, reason: string) =>
    taskError("PARSE_ERROR", row === null ? `${ref}: ${reason}` : `${ref}: row ${row}: ${reason}`),

  /** FR-025: missing fields win the code; the message lists both kinds by key. */
  templateFields: (missing: readonly string[], invalid: readonly string[]): TaskError => {
    if (missing.length === 0 && invalid.length === 0) {
      throw new RangeError("templateFields needs at least one missing or invalid field");
    }
    if (missing.length === 0)
      return taskError("TEMPLATE_FIELD_INVALID", `Invalid fields: ${invalid.join(", ")}`);
    const parts = [`Missing fields: ${missing.join(", ")}`];
    if (invalid.length > 0) parts.push(`invalid fields: ${invalid.join(", ")}`);
    return taskError("TEMPLATE_FIELD_MISSING", parts.join("; "));
  },

  mailSendFailed: (reason: string) => taskError("MAIL_SEND_FAILED", `Mail could not be sent: ${reason}`),

  mailRejected: (reason: string) => taskError("MAIL_REJECTED", `Mail was rejected: ${reason}`),

  /** An unclassified failure: only the error's `name` or `code` is kept, never its message. */
  unexpected: (type: string, nameOrCode: string) =>
    taskError("EXECUTOR_ERROR", `${type} failed unexpectedly (${nameOrCode})`),
});
