// 003 T084 — SC-006: a worker that dies mid-attempt leaves a `running` run behind; another worker
// ends it as stalled (RUN_STALLED) once it outlives timeout + STALL_GRACE_MS, and the retry runs.
import { SAMPLE_PAYLOADS, Script, ScriptedExecutor } from "@sta/application/testing";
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

beforeAll(async () => {
  infra = await startWorkerInfra();
});

afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.stop();
});

afterAll(async () => {
  await infra?.stop();
});

describe.each(ENGINES)("stalled-run recovery: %s engine", (engine) => {
  it("ends the lost attempt as stalled/RUN_STALLED, and the retry succeeds on another worker", async () => {
    await infra.reset();
    const hanging = new ScriptedExecutor().script(Script.hangIgnoringSignal());
    const first = await startHarnessWorker(infra, {
      engine,
      executors: hanging.asRegistry(),
      config: { dbLeaseMs: 2000 },
    });
    workers.push(first);
    const { scheduleId, runId } = await first.create({
      type: "EMAIL",
      payload: SAMPLE_PAYLOADS.EMAIL,
      scheduleAt: new Date(Date.now() + 300),
      maxAttempts: 3,
      timeoutMs: 1000,
    });
    await first.waitForRunStatus(runId, "running");
    await first.crash();

    const healthy = new ScriptedExecutor().script(Script.succeed({ recovered: true }));
    const second = await startHarnessWorker(infra, {
      engine,
      executors: healthy.asRegistry(),
      config: { stallGraceMs: 1000, resyncIntervalMs: 1000, dbLeaseMs: 2000 },
    });
    workers.push(second);

    const run = await second.waitForRunStatus(runId, ["success", "failed"], 20_000);

    expect(run).toMatchObject({ status: "success", attemptCount: 2, result: { recovered: true } });
    const [lost, retried] = await second.attempts(runId);
    expect(lost).toMatchObject({ attemptNo: 1, outcome: "stalled", errorCode: "RUN_STALLED" });
    // Not before timeout (1 s) + grace (1 s) after the lost attempt started.
    expect(lost!.finishedAt!.getTime() - lost!.startedAt.getTime()).toBeGreaterThanOrEqual(2000);
    expect(retried).toMatchObject({ attemptNo: 2, outcome: "success" });
    expect(hanging.calls).toHaveLength(1);
    expect(healthy.calls).toHaveLength(1);
    expect(second.logger.byEvent("run.stalled_recovered")[0]?.fields).toMatchObject({ scheduleId, runId });
    expect(await second.scheduleStatus(scheduleId)).toBe("completed");
  });
});
