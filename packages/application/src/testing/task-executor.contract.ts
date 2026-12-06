import { TaskError, type JsonValue, type TaskPayload } from "@sta/domain";
import type { ExecutionContext, TaskExecutor } from "../ports/task-executor.js";
import { InMemoryLogger } from "./in-memory-logger.js";
import type { TestApi } from "./test-api.js";

export interface TaskExecutorHarness {
  readonly make: () => TaskExecutor;
  /** A valid payload for the executor's type. */
  readonly payload: () => TaskPayload;
  /** An executor (of the same type) that fails in a classified way, if it can be made to. */
  readonly makeFailing?: (kind: "retryable" | "permanent") => TaskExecutor;
  /** An executor whose work only ends when its signal aborts, if it can be made to. */
  readonly makeSlow?: () => TaskExecutor;
}

const MAX_RESULT_BYTES = 64 * 1024;
const MAX_MESSAGE = 500;
const UPPER_SNAKE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;

function context(attempt = 1, signal: AbortSignal = new AbortController().signal): ExecutionContext {
  return { signal, runId: "0193a3f2-0000-7000-8000-00000000c0de", attempt, logger: new InMemoryLogger() };
}

/** Settles with "late" if `promise` has not settled after `ms` of real time. */
function within<T>(promise: Promise<T>, ms: number): Promise<"settled" | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), ms);
  });
  const settled = promise.then(
    () => "settled" as const,
    () => "settled" as const,
  );
  return Promise.race([settled, late]).finally(() => clearTimeout(timer));
}

/**
 * Obligations X1, X2, X4 and X5 every `TaskExecutor` must meet (Constitution V;
 * specs/003-scheduler-engine/contracts/task-executor.md#suite). Imports nothing from vitest.
 */
export function describeTaskExecutorContract(t: TestApi, label: string, harness: TaskExecutorHarness): void {
  t.describe(`TaskExecutor contract: ${label}`, () => {
    t.it("X1: resolves with a JSON result of at most 64 KB that survives a round trip", async () => {
      const result = await harness.make().execute(harness.payload(), context());
      const serialised = JSON.stringify(result) as string | undefined;

      t.expect(serialised).toBeDefined();
      t.expect(new TextEncoder().encode(serialised ?? "").length).toBeLessThanOrEqual(MAX_RESULT_BYTES);
      t.expect(JSON.parse(serialised ?? "null") as JsonValue).toEqual(result);
    });

    t.it("X5: a second call for the same run with the next attempt behaves like the first", async () => {
      const executor = harness.make();
      const first = await executor.execute(harness.payload(), context(1));
      const second = await executor.execute(harness.payload(), context(2));

      t.expect(typeof second).toBe(typeof first);
      t.expect(JSON.stringify(second) === undefined).toBe(false);
    });

    const makeFailing = harness.makeFailing;
    if (makeFailing) {
      for (const kind of ["retryable", "permanent"] as const) {
        t.it(`X2: a ${kind} failure rejects with a TaskError (UPPER_SNAKE code, message ≤ 500)`, async () => {
          let caught: unknown;
          try {
            await makeFailing(kind).execute(harness.payload(), context());
          } catch (error) {
            caught = error;
          }

          t.expect(caught instanceof TaskError).toBe(true);
          const error = caught as TaskError;
          t.expect(UPPER_SNAKE.test(error.code)).toBe(true);
          t.expect(error.message.length).toBeLessThanOrEqual(MAX_MESSAGE);
          t.expect(error.retryable).toBe(kind === "retryable");
        });
      }
    }

    const makeSlow = harness.makeSlow;
    if (makeSlow) {
      t.it("X4: settles within 1 s of its signal aborting", async () => {
        const controller = new AbortController();
        const work = makeSlow().execute(harness.payload(), context(1, controller.signal));
        work.catch(() => undefined);

        controller.abort(new Error("deadline"));

        t.expect(await within(work, 1000)).toBe("settled");
      });
    }
  });
}
