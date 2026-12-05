// 003 T086 — SC-002: two workers on one engine, each run handed off twice; every run executes
// exactly once, and both workers take part.
import { SAMPLE_PAYLOADS, ScriptedExecutor } from "@sta/application/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  ENGINES,
  startHarnessWorker,
  startWorkerInfra,
  type HarnessWorker,
  type WorkerInfra,
} from "./support/worker-harness.js";

const RUNS = 200;

let infra: WorkerInfra;
const workers: HarnessWorker[] = [];

beforeAll(async () => {
  infra = await startWorkerInfra();
});

afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.stop();
});

afterAll(async () => {
  await infra?.stop();
});

describe.each(ENGINES)("two workers: %s engine", (engine) => {
  it(`executes each of ${RUNS} doubly handed-off runs exactly once, on both workers`, async () => {
    await infra.reset();
    const executors = [new ScriptedExecutor(), new ScriptedExecutor()] as const;
    for (const executor of executors) {
      workers.push(await startHarnessWorker(infra, { engine, executors: executor.asRegistry() }));
    }
    const [a, b] = workers as [HarnessWorker, HarnessWorker];

    // Far enough ahead that every hand-off lands before the due time, even on a loaded machine.
    const dueAt = new Date(Date.now() + 20_000);
    const runIds: string[] = [];
    const handOffTwice = async () => {
      const { runId } = await a.create({ type: "EMAIL", payload: SAMPLE_PAYLOADS.EMAIL, scheduleAt: dueAt });
      runIds.push(runId);
      // The second hand-off of the same attempt, through the other worker's producer.
      await b.engine.scheduleRun({ runId, attempt: 1, dueAt, correlationId: "corr-second-handoff" });
    };
    for (let batch = 0; batch < RUNS / 10; batch += 1) {
      await Promise.all(Array.from({ length: 10 }, handOffTwice));
    }
    expect(Date.now()).toBeLessThan(dueAt.getTime()); // every hand-off happened before the due time

    await expect
      .poll(() => infra.prisma.taskRun.count({ where: { status: "success" } }), {
        timeout: 60_000,
        interval: 250,
      })
      .toBe(RUNS);
    // Let any duplicate delivery arrive before counting.
    await new Promise((resolve) => setTimeout(resolve, 1000));

    const calls = executors.map((executor) => executor.calls.length);
    const [onA = 0, onB = 0] = calls;
    expect(onA + onB).toBe(RUNS);
    expect(onA).toBeGreaterThan(0);
    expect(onB).toBeGreaterThan(0);
    const executed = executors.flatMap((executor) => executor.calls.map((call) => call.runId));
    expect(new Set(executed)).toEqual(new Set(runIds));
    expect(await infra.prisma.runAttempt.count()).toBe(RUNS);
    expect(await infra.prisma.taskRun.count({ where: { attemptCount: 1 } })).toBe(RUNS);
    console.info(`[${engine}] executor calls per worker: ${calls.join(" / ")}`);
  }, 120_000);
});
