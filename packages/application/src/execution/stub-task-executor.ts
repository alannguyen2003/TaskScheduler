import type { JsonValue, TaskPayload, TaskType } from "@sta/domain";
import type { ExecutionContext, TaskExecutor } from "../ports/task-executor.js";

/**
 * A test and reference stand-in (003 FR-031): it does no work and resolves at once with
 * `{ stub: true, type, runId, attempt }`. It never reads the payload. Since 004 it is not wired in
 * production; it stays as the reference run of the executor contract suite and for tests that
 * need an executor with no side effects (004 research R16).
 */
export class StubTaskExecutor implements TaskExecutor {
  constructor(readonly type: TaskType) {}

  execute(_payload: TaskPayload, ctx: ExecutionContext): Promise<JsonValue> {
    return Promise.resolve({ stub: true, type: this.type, runId: ctx.runId, attempt: ctx.attempt });
  }
}
