import { TaskError, type JsonValue, type TaskPayload, type TaskType } from "@sta/domain";
import type { Logger } from "../ports/logger.js";
import type { ExecutionContext, TaskExecutor, TaskExecutorRegistry } from "../ports/task-executor.js";

/** One scripted outcome (003 research R14, FR-032). */
export type ScriptStep =
  | { readonly kind: "succeed"; readonly result: JsonValue }
  | { readonly kind: "failRetryable"; readonly code: string; readonly message: string }
  | { readonly kind: "failPermanent"; readonly code: string; readonly message: string }
  /** Never settles on its own; rejects with the signal's reason once it aborts (honours X4). */
  | { readonly kind: "hang" }
  /** Never settles until `release()`, even after the signal aborts (breaks X4 on purpose). */
  | { readonly kind: "hangIgnoringSignal" }
  | { readonly kind: "throwUnclassified"; readonly message: string };

export const Script = {
  succeed: (result: JsonValue = { ok: true }): ScriptStep => ({ kind: "succeed", result }),
  failRetryable: (code = "TEMPORARY_FAILURE", message = "scripted retryable failure"): ScriptStep => ({
    kind: "failRetryable",
    code,
    message,
  }),
  failPermanent: (code = "PERMANENT_FAILURE", message = "scripted permanent failure"): ScriptStep => ({
    kind: "failPermanent",
    code,
    message,
  }),
  hang: (): ScriptStep => ({ kind: "hang" }),
  hangIgnoringSignal: (): ScriptStep => ({ kind: "hangIgnoringSignal" }),
  throwUnclassified: (message = "scripted unclassified error"): ScriptStep => ({
    kind: "throwUnclassified",
    message,
  }),
};

export interface ExecutorCall {
  readonly type: TaskType;
  readonly runId: string;
  readonly attempt: number;
  readonly signal: AbortSignal;
  /** The attempt's logger (004 research R4). */
  readonly logger: Logger;
  readonly step: ScriptStep;
}

/**
 * A `TaskExecutor` whose outcome is scripted per call: queued steps are used in order, then the
 * default step. It records every call. `asRegistry()` serves it for every task type.
 */
export class ScriptedExecutor implements TaskExecutor {
  readonly calls: ExecutorCall[] = [];
  readonly #queue: ScriptStep[] = [];
  readonly #held: (() => void)[] = [];

  constructor(
    readonly type: TaskType = "EMAIL",
    private readonly fallback: ScriptStep = Script.succeed(),
  ) {}

  /** Queues steps for the next calls, in order. */
  script(...steps: ScriptStep[]): this {
    this.#queue.push(...steps);
    return this;
  }

  /** Settles every `hangIgnoringSignal` call still pending (with `{ released: true }`). */
  release(): void {
    for (const settle of this.#held.splice(0)) settle();
  }

  /** In-flight calls stuck on `hangIgnoringSignal`. */
  get heldCount(): number {
    return this.#held.length;
  }

  /** A registry that serves this executor for every task type (one script, one call log). */
  asRegistry(): TaskExecutorRegistry {
    return { get: () => this };
  }

  execute(payload: TaskPayload, ctx: ExecutionContext): Promise<JsonValue> {
    const step = this.#queue.shift() ?? this.fallback;
    this.calls.push({
      type: payload.type,
      runId: ctx.runId,
      attempt: ctx.attempt,
      signal: ctx.signal,
      logger: ctx.logger,
      step,
    });
    switch (step.kind) {
      case "succeed":
        return Promise.resolve(step.result);
      case "failRetryable":
        return Promise.reject(new TaskError(step.code, step.message, true));
      case "failPermanent":
        return Promise.reject(new TaskError(step.code, step.message, false));
      case "throwUnclassified":
        return Promise.reject(new Error(step.message));
      case "hang":
        return new Promise<JsonValue>((_resolve, reject) => {
          const abort = () => reject(ctx.signal.reason as Error);
          if (ctx.signal.aborted) abort();
          else ctx.signal.addEventListener("abort", abort, { once: true });
        });
      case "hangIgnoringSignal":
        return new Promise<JsonValue>((resolve) => {
          this.#held.push(() => resolve({ released: true }));
        });
    }
  }
}
