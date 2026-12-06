import { TaskError, TaskPayload } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { InMemoryLogger } from "./in-memory-logger.js";
import { SAMPLE_PAYLOADS } from "./schedule-builders.js";
import { Script, ScriptedExecutor } from "./scripted-executor.js";

const payload = TaskPayload.of("FILE_READ", SAMPLE_PAYLOADS.FILE_READ, { maxImportFiles: 20 });

function ctx(attempt = 1) {
  const controller = new AbortController();
  return {
    controller,
    ctx: { signal: controller.signal, runId: "run-1", attempt, logger: new InMemoryLogger() },
  };
}

describe("ScriptedExecutor", () => {
  it("uses queued steps in order, then the default step", async () => {
    const executor = new ScriptedExecutor().script(Script.succeed({ n: 1 }), Script.succeed({ n: 2 }));

    await expect(executor.execute(payload, ctx().ctx)).resolves.toEqual({ n: 1 });
    await expect(executor.execute(payload, ctx().ctx)).resolves.toEqual({ n: 2 });
    await expect(executor.execute(payload, ctx().ctx)).resolves.toEqual({ ok: true });
  });

  it("rejects with a retryable or permanent TaskError", async () => {
    const executor = new ScriptedExecutor().script(
      Script.failRetryable("SMTP_DOWN", "try later"),
      Script.failPermanent("FILE_NOT_FOUND", "missing"),
    );

    await expect(executor.execute(payload, ctx().ctx)).rejects.toMatchObject({
      name: "TaskError",
      code: "SMTP_DOWN",
      retryable: true,
    });
    const permanent = executor.execute(payload, ctx().ctx);
    await expect(permanent).rejects.toBeInstanceOf(TaskError);
    await expect(permanent).rejects.toMatchObject({ code: "FILE_NOT_FOUND", retryable: false });
  });

  it("throws an unclassified error", async () => {
    const executor = new ScriptedExecutor().script(Script.throwUnclassified("boom"));
    const outcome = executor.execute(payload, ctx().ctx);

    await expect(outcome).rejects.toThrow("boom");
    await expect(outcome).rejects.not.toBeInstanceOf(TaskError);
  });

  it("hangs until the signal aborts, then rejects with its reason", async () => {
    const executor = new ScriptedExecutor().script(Script.hang());
    const { controller, ctx: context } = ctx();
    const outcome = executor.execute(payload, context);

    controller.abort(new Error("deadline"));

    await expect(outcome).rejects.toThrow("deadline");
  });

  it("ignores the signal on hangIgnoringSignal until released", async () => {
    const executor = new ScriptedExecutor().script(Script.hangIgnoringSignal());
    const { controller, ctx: context } = ctx();
    let settled = false;
    const outcome = executor.execute(payload, context).finally(() => {
      settled = true;
    });

    controller.abort(new Error("deadline"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(settled).toBe(false);
    expect(executor.heldCount).toBe(1);

    executor.release();
    await expect(outcome).resolves.toEqual({ released: true });
    expect(executor.heldCount).toBe(0);
  });

  it("records the type, run id, attempt and signal of every call", async () => {
    const executor = new ScriptedExecutor();
    const { ctx: context } = ctx(3);

    await executor.execute(payload, context);

    expect(executor.calls).toHaveLength(1);
    expect(executor.calls[0]).toMatchObject({
      type: "FILE_READ",
      runId: "run-1",
      attempt: 3,
      step: { kind: "succeed" },
    });
    expect(executor.calls[0]?.signal).toBe(context.signal);
  });

  it("serves itself for every type through asRegistry", () => {
    const executor = new ScriptedExecutor();
    const registry = executor.asRegistry();

    expect(registry.get("EMAIL")).toBe(executor);
    expect(registry.get("FILE_IMPORT")).toBe(executor);
  });
});
