import {
  clipErrorMessage,
  RUN_ERROR_CODES,
  TaskError,
  type AttemptResult,
  type JsonValue,
  type TaskPayload,
} from "@sta/domain";
import type { Clock } from "../../ports/clock.js";
import type { Logger } from "../../ports/logger.js";
import type { TaskExecutor } from "../../ports/task-executor.js";

/** The largest result stored on a run, serialised (contracts/task-executor.md X1). */
export const MAX_RESULT_BYTES = 64 * 1024;

/** The abort reason an executor's signal carries when its attempt times out. */
export class TaskTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Task timed out after ${timeoutMs} ms`);
    this.name = "TaskTimeoutError";
  }
}

/** How the attempt ended, plus the original error for logging (its stack is logged, never stored). */
export type ExecutorOutcome = AttemptResult & { readonly cause?: unknown };

export interface RunExecutorInput {
  readonly executor: TaskExecutor;
  readonly payload: TaskPayload;
  readonly runId: string;
  readonly attempt: number;
  readonly timeoutMs: number;
  readonly clock: Clock;
  /** Passed to the executor as `ctx.logger` (004 research R4). */
  readonly logger: Logger;
}

const TIMED_OUT = Symbol("timed out");

/**
 * Runs one attempt under its timeout (research R5): the executor races `clock.delay(timeoutMs)`.
 * If the timer wins, the executor's signal is aborted with a `TaskTimeoutError` and the attempt
 * is `TASK_TIMEOUT` (retryable); the executor is not waited for any longer. If the executor
 * settles first, the timer is cancelled. Never rejects.
 */
export async function runExecutorWithTimeout(input: RunExecutorInput): Promise<ExecutorOutcome> {
  const execution = new AbortController();
  const timer = new AbortController();
  const timeout = input.clock.delay(input.timeoutMs, timer.signal).then(
    () => TIMED_OUT,
    () => undefined, // cancelled because the executor settled first
  );
  let work: Promise<JsonValue>;
  try {
    work = input.executor.execute(input.payload, {
      signal: execution.signal,
      runId: input.runId,
      attempt: input.attempt,
      logger: input.logger,
    });
  } catch (error) {
    work = Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }

  try {
    const winner = await Promise.race([work, timeout]);
    if (winner === TIMED_OUT) {
      const reason = new TaskTimeoutError(input.timeoutMs);
      execution.abort(reason);
      work.catch(() => undefined); // a late settlement is ignored
      return {
        kind: "timeout",
        error: { code: RUN_ERROR_CODES.TASK_TIMEOUT, message: reason.message, retryable: true },
      };
    }
    return checkResult(winner as JsonValue);
  } catch (error) {
    return classify(error);
  } finally {
    timer.abort();
  }
}

function checkResult(result: JsonValue): ExecutorOutcome {
  let serialised: string | undefined;
  try {
    serialised = JSON.stringify(result);
  } catch (error) {
    return executorError("Task result is not JSON-serialisable", false, error);
  }
  if (serialised === undefined) return executorError("Task result is not JSON-serialisable", false);
  if (new TextEncoder().encode(serialised).length > MAX_RESULT_BYTES) {
    return executorError(`Task result exceeds ${MAX_RESULT_BYTES} bytes`, false);
  }
  return { kind: "success", result };
}

function classify(error: unknown): ExecutorOutcome {
  if (error instanceof TaskError) return { kind: "failed", error: error.toRunError(), cause: error };
  const message = error instanceof Error ? error.message : String(error);
  return executorError(message, true, error);
}

function executorError(message: string, retryable: boolean, cause?: unknown): ExecutorOutcome {
  return {
    kind: "failed",
    error: { code: RUN_ERROR_CODES.EXECUTOR_ERROR, message: clipErrorMessage(message), retryable },
    ...(cause === undefined ? {} : { cause }),
  };
}
