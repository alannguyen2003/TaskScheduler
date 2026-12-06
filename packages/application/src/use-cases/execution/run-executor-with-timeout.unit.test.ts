// 003 T036 — the executor runs under a timeout measured on the Clock (research R5, FR-014).
// 004 T008 — it passes the attempt's logger to the executor as `ctx.logger` (research R4).
import { TaskPayload, type JsonValue } from "@sta/domain";
import { describe, expect, it } from "vitest";
import type { ExecutionContext, TaskExecutor } from "../../ports/task-executor.js";
import { FakeClock } from "../../testing/fake-clock.js";
import { InMemoryLogger } from "../../testing/in-memory-logger.js";
import { SAMPLE_PAYLOADS } from "../../testing/schedule-builders.js";
import { Script, ScriptedExecutor } from "../../testing/scripted-executor.js";
import { runExecutorWithTimeout, TaskTimeoutError } from "./run-executor-with-timeout.js";

const payload = TaskPayload.of("EMAIL", SAMPLE_PAYLOADS.EMAIL, { maxImportFiles: 20 });
const logger = new InMemoryLogger();

function setup(...steps: ReturnType<typeof Script.succeed>[]) {
  const clock = new FakeClock("2026-12-04T11:00:00.000Z");
  const executor = new ScriptedExecutor("EMAIL").script(...steps);
  const run = (timeoutMs = 1000) =>
    runExecutorWithTimeout({ executor, payload, runId: "run-1", attempt: 2, timeoutMs, clock, logger });
  return { clock, executor, run };
}

/** An executor that resolves with whatever value it is given (bypassing JSON typing). */
const returning = (value: unknown): TaskExecutor => ({
  type: "EMAIL",
  execute: () => Promise.resolve(value as JsonValue),
});

describe("runExecutorWithTimeout", () => {
  it("returns the executor's result and passes it the run, attempt and a live signal", async () => {
    const { executor, run, clock } = setup(Script.succeed({ sent: 1 }));

    await expect(run()).resolves.toEqual({ kind: "success", result: { sent: 1 } });
    expect(executor.calls[0]).toMatchObject({ runId: "run-1", attempt: 2 });
    expect(executor.calls[0]?.signal.aborted).toBe(false);
    expect(clock.pendingTimers()).toBe(0);
  });

  it("passes a TaskError through as the attempt's error", async () => {
    const { run } = setup(Script.failPermanent("FILE_NOT_FOUND", "missing"));

    await expect(run()).resolves.toMatchObject({
      kind: "failed",
      error: { code: "FILE_NOT_FOUND", message: "missing", retryable: false },
    });
  });

  it("records an unclassified throw as EXECUTOR_ERROR, retryable, with its message clipped to 500", async () => {
    const { run } = setup(Script.throwUnclassified("x".repeat(600)));

    const outcome = await run();

    expect(outcome).toMatchObject({ kind: "failed", error: { code: "EXECUTOR_ERROR", retryable: true } });
    if (outcome.kind === "success") throw new Error("unexpected success");
    expect(outcome.error.message).toHaveLength(500);
    expect(outcome.cause).toBeInstanceOf(Error);
  });

  it("times out exactly at timeoutMs, aborting the signal with a TaskTimeoutError", async () => {
    const { run, clock, executor } = setup(Script.hang());
    let settled = false;
    const outcome = run(1000).finally(() => {
      settled = true;
    });

    await clock.advance(999);
    expect(settled).toBe(false);
    await clock.advance(1);

    await expect(outcome).resolves.toEqual({
      kind: "timeout",
      error: { code: "TASK_TIMEOUT", message: "Task timed out after 1000 ms", retryable: true },
    });
    const signal = executor.calls[0]?.signal;
    expect(signal?.aborted).toBe(true);
    expect(signal?.reason).toBeInstanceOf(TaskTimeoutError);
  });

  it("times out an executor that ignores its signal, without waiting for it", async () => {
    const { run, clock, executor } = setup(Script.hangIgnoringSignal());
    const outcome = run(500);

    await clock.advance(500);

    await expect(outcome).resolves.toMatchObject({ kind: "timeout", error: { code: "TASK_TIMEOUT" } });
    expect(executor.heldCount).toBe(1);
    executor.release();
  });

  it("cancels the timer when the executor settles first", async () => {
    const { run, clock } = setup(Script.failRetryable());

    await run(60_000);

    expect(clock.pendingTimers()).toBe(0);
  });

  it("records a result over 64 KB as EXECUTOR_ERROR, permanent (X1)", async () => {
    const clock = new FakeClock();
    const big = { data: "x".repeat(64 * 1024) };

    const outcome = await runExecutorWithTimeout({
      executor: returning(big),
      payload,
      runId: "run-1",
      attempt: 1,
      timeoutMs: 1000,
      clock,
      logger,
    });

    expect(outcome).toMatchObject({ kind: "failed", error: { code: "EXECUTOR_ERROR", retryable: false } });
  });

  it("records a result that is not JSON as EXECUTOR_ERROR, permanent (X1)", async () => {
    const outcome = await runExecutorWithTimeout({
      executor: returning(undefined),
      payload,
      runId: "run-1",
      attempt: 1,
      timeoutMs: 1000,
      clock: new FakeClock(),
      logger,
    });

    expect(outcome).toMatchObject({ kind: "failed", error: { code: "EXECUTOR_ERROR", retryable: false } });
  });

  it("gives the executor the context it was called with", async () => {
    let seen: ExecutionContext | undefined;
    const executor: TaskExecutor = {
      type: "EMAIL",
      execute: (_payload, ctx) => {
        seen = ctx;
        return Promise.resolve(null);
      },
    };

    await runExecutorWithTimeout({
      executor,
      payload,
      runId: "run-9",
      attempt: 4,
      timeoutMs: 10,
      clock: new FakeClock(),
      logger,
    });

    expect(seen).toMatchObject({ runId: "run-9", attempt: 4 });
    expect(seen?.logger).toBe(logger);
  });
});
