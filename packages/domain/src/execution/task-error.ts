import type { RunError } from "../schedules/task-run.js";

/** Run-level error codes the system itself produces (docs/api-contract.md §5). All are retryable. */
export const RUN_ERROR_CODES = {
  TASK_TIMEOUT: "TASK_TIMEOUT",
  RUN_STALLED: "RUN_STALLED",
  EXECUTOR_ERROR: "EXECUTOR_ERROR",
} as const;
export type RunErrorCode = (typeof RUN_ERROR_CODES)[keyof typeof RUN_ERROR_CODES];

/** The longest error message stored on an attempt or a run (contracts/task-executor.md X2). */
export const MAX_ERROR_MESSAGE = 500;

export function clipErrorMessage(message: string): string {
  return message.length > MAX_ERROR_MESSAGE ? message.slice(0, MAX_ERROR_MESSAGE) : message;
}

/**
 * A classified task failure, thrown by executors (contracts/task-executor.md X2). Not a
 * `DomainError`: it is recorded on the attempt and never reaches HTTP.
 */
export class TaskError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "TaskError";
  }

  toRunError(): RunError {
    return { code: this.code, message: clipErrorMessage(this.message), retryable: this.retryable };
  }
}
