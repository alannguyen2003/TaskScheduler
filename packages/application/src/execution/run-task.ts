import { TaskError, TaskErrors, type JsonValue, type TaskType } from "@sta/domain";
import type { Clock } from "../ports/clock.js";
import type { LogFields } from "../ports/logger.js";
import type { ExecutionContext } from "../ports/task-executor.js";
import { TaskTimeoutError } from "../use-cases/execution/run-executor-with-timeout.js";

/** What an executor's work produced: its result and the per-type `task.completed` fields. */
export interface TaskSuccess {
  readonly result: JsonValue;
  /** Counts and sizes only (contracts/logging.md, FR-007). */
  readonly fields: LogFields;
}

/** An error name or code is kept only when it looks like an identifier (it could be anything). */
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

function identifier(value: unknown): string | undefined {
  return typeof value === "string" && IDENTIFIER.test(value) ? value : undefined;
}

/** The loggable traits of an unclassified error: its name and code, never its message. */
function traitsOf(error: unknown): { errName?: string; errCode?: string } {
  if (typeof error !== "object" || error === null) return {};
  const traits: { errName?: string; errCode?: string } = {};
  const errName = identifier((error as { name?: unknown }).name);
  const errCode = identifier((error as { code?: unknown }).code);
  if (errName !== undefined) traits.errName = errName;
  if (errCode !== undefined) traits.errCode = errCode;
  return traits;
}

/**
 * The retryable `EXECUTOR_ERROR` for an error no rule classifies, naming only its code or name
 * (never its message, which might quote payload data). FILE_IMPORT uses it per file.
 */
export function unexpectedFailure(type: TaskType, error: unknown) {
  const traits = traitsOf(error);
  return TaskErrors.unexpected(type, traits.errCode ?? traits.errName ?? "unknown");
}

/**
 * Runs an executor's work with the behaviour every 004 executor shares (research R3, R4):
 * - exactly one `task.completed` (info) or `task.failed` (warn) record on `ctx.logger`, with
 *   `type` and `durationMs` from `clock`;
 * - a `TaskError` is rethrown as is;
 * - any other error becomes a retryable `EXECUTOR_ERROR` naming only the error's code or name,
 *   so no message that might quote payload data is ever stored or logged (SC-007);
 * - once the attempt's signal has aborted, the signal's reason is rethrown (X4).
 *
 * `failureFields` adds per-type fields to a classified `task.failed` record (FILE_IMPORT's
 * `failedFiles`, contracts/logging.md); counts only.
 */
export async function runTask(
  type: TaskType,
  ctx: ExecutionContext,
  clock: Clock,
  work: () => Promise<TaskSuccess>,
  failureFields: () => LogFields = () => ({}),
): Promise<JsonValue> {
  const startedAt = clock.now().getTime();
  const durationMs = (): number => clock.now().getTime() - startedAt;
  try {
    const { result, fields } = await work();
    ctx.logger.info("task.completed", { type, durationMs: durationMs(), ...fields });
    return result;
  } catch (error) {
    if (ctx.signal.aborted) {
      const reason: unknown = ctx.signal.reason;
      ctx.logger.warn("task.failed", {
        type,
        durationMs: durationMs(),
        errorCode: reason instanceof TaskTimeoutError ? "TASK_TIMEOUT" : "EXECUTOR_ERROR",
        retryable: true,
        aborted: true,
      });
      throw reason;
    }
    if (error instanceof TaskError) {
      ctx.logger.warn("task.failed", {
        type,
        durationMs: durationMs(),
        errorCode: error.code,
        retryable: error.retryable,
        ...failureFields(),
      });
      throw error;
    }
    const traits = traitsOf(error);
    const failure = TaskErrors.unexpected(type, traits.errCode ?? traits.errName ?? "unknown");
    ctx.logger.warn("task.failed", {
      type,
      durationMs: durationMs(),
      errorCode: failure.code,
      retryable: failure.retryable,
      ...traits,
      ...failureFields(),
    });
    throw failure;
  }
}
