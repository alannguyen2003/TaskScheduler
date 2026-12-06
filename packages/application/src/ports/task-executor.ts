import type { JsonValue, TaskPayload, TaskType } from "@sta/domain";
import type { Logger } from "./logger.js";

/** What an executor knows about the attempt it runs (specs/003-scheduler-engine/contracts/task-executor.md). */
export interface ExecutionContext {
  /** Aborted when the attempt times out; never aborted otherwise. Executors honour it (X4). */
  readonly signal: AbortSignal;
  readonly runId: string;
  readonly attempt: number;
  /**
   * The attempt's logger, bound with its correlation fields (`scheduleId`, `runId`, `attempt`,
   * `engine`, `originCorrelationId`, `deliveryCorrelationId`). Executors log through it, never
   * with payload content (004 research R4, FR-007).
   */
  readonly logger: Logger;
}

/**
 * Runs one task type. Obligations X1–X6:
 * - resolve with a JSON-serialisable result of at most 64 KB (X1);
 * - reject with `TaskError` for a classified failure (X2); anything else is `EXECUTOR_ERROR`,
 *   retryable (X3);
 * - honour `signal` (X4), be safe to call again with a higher attempt (X5), never log the
 *   payload (X6).
 */
export interface TaskExecutor {
  readonly type: TaskType;
  execute(payload: TaskPayload, ctx: ExecutionContext): Promise<JsonValue>;
}

export interface TaskExecutorRegistry {
  /** The executor for `type`. Every `TaskType` has one (checked when the registry is built). */
  get(type: TaskType): TaskExecutor;
}

export const TASK_EXECUTORS = Symbol("TASK_EXECUTORS");
