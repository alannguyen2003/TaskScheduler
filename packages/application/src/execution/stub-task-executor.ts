import type { JsonValue, TaskPayload, TaskType } from "@sta/domain";
import type { ExecutionContext, TaskExecutor } from "../ports/task-executor.js";

/**
 * The production stand-in for every task type until feature 004 (FR-031): it does no work and
 * resolves at once with `{ stub: true, type, runId, attempt }`. It never reads the payload.
 */
export class StubTaskExecutor implements TaskExecutor {
  constructor(readonly type: TaskType) {}

  execute(_payload: TaskPayload, ctx: ExecutionContext): Promise<JsonValue> {
    return Promise.resolve({ stub: true, type: this.type, runId: ctx.runId, attempt: ctx.attempt });
  }
}
