// 003 T095 — SC-010: on SIGTERM the worker stops taking deliveries, lets in-flight attempts finish
// up to SHUTDOWN_GRACE_MS, and exits 0 within that limit + 5 s. Attempts it had to cut off stay
// `running` (stalled recovery takes them); runs that fall due meanwhile go to the next worker.
import type { TaskExecutor } from "@sta/application";
import { SAMPLE_PAYLOADS, Script, ScriptedExecutor } from "@sta/application/testing";
import type { JsonValue } from "@sta/domain";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  ENGINES,
  startHarnessWorker,
  startWorkerInfra,
  type HarnessWorker,
  type WorkerInfra,
} from "./support/worker-harness.js";

let infra: WorkerInfra;
const workers: HarnessWorker[] = [];
const hanging: ScriptedExecutor[] = [];

beforeAll(async () => {
  infra = await startWorkerInfra();
});

afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.stop();
  for (const executor of hanging.splice(0)) executor.release();
});

afterAll(async () => {
  await infra?.stop();
});

/** Takes `ms` per call and succeeds; counts its calls. */
function slowExecutor(ms: number) {
  const calls: string[] = [];
  const executor: TaskExecutor = {
    type: "EMAIL",
    execute: (_payload, ctx) => {
      calls.push(ctx.runId);
      return new Promise<JsonValue>((resolve) => setTimeout(() => resolve({ slow: true }), ms));
    },
  };
  return { calls, registry: { get: () => executor } };
}

const email = (inMs: number) => ({
  type: "EMAIL" as const,
  payload: SAMPLE_PAYLOADS.EMAIL,
  scheduleAt: new Date(Date.now() + inMs),
});

describe.each(ENGINES)("worker shutdown: %s engine (SC-010)", (engine) => {
  it("finishes in-flight attempts, takes nothing new, exits 0; the next worker runs what fell due", async () => {
    await infra.reset();
    const slow = slowExecutor(1000);
    const worker = await startHarnessWorker(infra, { engine, executors: slow.registry });
    workers.push(worker);
    const first = await worker.create(email(500));
    const second = await worker.create(email(500));
    await worker.waitForRunStatus(first.runId, "running");
    await worker.waitForRunStatus(second.runId, "running");

    const stopping = worker.stop();
    const dueDuringShutdown = await worker.create(email(200));
    const startedAt = Date.now();
    await stopping;

    expect(worker.exitCodes).toEqual([0]);
    expect(Date.now() - startedAt).toBeLessThan(worker.config.shutdownGraceMs + 5000);
    for (const { runId } of [first, second]) {
      expect((await worker.waitForRunStatus(runId, ["success"], 1000)).status).toBe("success");
    }
    expect(slow.calls).not.toContain(dueDuringShutdown.runId);
    expect(await worker.attempts(dueDuringShutdown.runId)).toEqual([]);
    const events = worker.logger.entries.map((entry) => entry.event);
    const stoppedAt = events.indexOf("engine.stopped");
    expect(stoppedAt).toBeGreaterThan(events.indexOf("app.shutdown_started"));
    expect(stoppedAt).toBeLessThan(events.indexOf("app.shutdown_completed"));
    expect(worker.logger.byEvent("engine.stopped")[0]?.fields).toMatchObject({
      engine,
      drained: true,
      abandoned: 0,
    });

    const next = await startHarnessWorker(infra, { engine });
    workers.push(next);
    const run = await next.waitForRunStatus(dueDuringShutdown.runId, ["success", "failed"], 20_000);
    expect(run.status).toBe("success");
    expect(await next.attempts(dueDuringShutdown.runId)).toHaveLength(1);
  }, 60_000);

  it("with an attempt that ignores cancellation, exits within SHUTDOWN_GRACE_MS + 5 s and leaves it running", async () => {
    await infra.reset();
    const executor = new ScriptedExecutor().script(Script.hangIgnoringSignal());
    hanging.push(executor);
    const worker = await startHarnessWorker(infra, {
      engine,
      executors: executor.asRegistry(),
      config: { shutdownGraceMs: 2000 },
    });
    workers.push(worker);
    const { runId } = await worker.create(email(300));
    await worker.waitForRunStatus(runId, "running");

    const startedAt = Date.now();
    await worker.stop();
    const tookMs = Date.now() - startedAt;

    expect(tookMs).toBeGreaterThanOrEqual(2000);
    expect(tookMs).toBeLessThan(2000 + 5000);
    expect(worker.exitCodes).toEqual([0]);
    expect(worker.logger.byEvent("engine.stopped")[0]?.fields).toMatchObject({
      drained: false,
      abandoned: 1,
    });
    const run = await infra.prisma.taskRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe("running");
    expect((await worker.attempts(runId)).map((a) => a.outcome)).toEqual(["running"]);
  }, 60_000);
});
