// 003 T085 — SC-003: nothing is lost across restarts. Resync hands off what PostgreSQL holds,
// whatever the engine held before (or never held), and repairs recurring schedules (FR-027–FR-029).
// Every case ends with all its runs `success` and exactly one attempt each.
import { SAMPLE_PAYLOADS } from "@sta/application/testing";
import type { EngineName } from "@sta/application";
import { createRedisClient } from "@sta/infrastructure";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createWithLostHandOff,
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

async function start(engine: EngineName): Promise<HarnessWorker> {
  const worker = await startHarnessWorker(infra, { engine });
  workers.push(worker);
  return worker;
}

async function stop(worker: HarnessWorker): Promise<void> {
  workers.splice(workers.indexOf(worker), 1);
  await worker.stop();
}

const oneOff = (inMs: number) => ({
  type: "FILE_READ" as const,
  payload: SAMPLE_PAYLOADS.FILE_READ,
  scheduleAt: new Date(Date.now() + inMs),
});

/** Every given run ends `success` with exactly one attempt. */
async function expectEachRanOnce(worker: HarnessWorker, runIds: readonly string[], timeoutMs = 20_000) {
  for (const runId of runIds) {
    expect((await worker.waitForRunStatus(runId, ["success", "failed"], timeoutMs)).status).toBe("success");
  }
  // Late redeliveries of the same attempts must not add anything.
  await new Promise((resolve) => setTimeout(resolve, 500));
  for (const runId of runIds) {
    expect(await worker.attempts(runId), runId).toHaveLength(1);
  }
}

async function wipeEngineState(engine: EngineName): Promise<void> {
  if (engine === "db") {
    await infra.prisma.$executeRawUnsafe("TRUNCATE scheduler_jobs");
    return;
  }
  const redis = createRedisClient({ redisUrl: infra.redisUrl, connectTimeoutMs: 2000 });
  try {
    await redis.connect();
    await redis.flushall();
  } finally {
    redis.disconnect();
  }
}

describe.each(ENGINES)("resync on restart: %s engine", (engine) => {
  it("executes runs created while no worker ran and whose hand-off was lost", async () => {
    await infra.reset();
    const created = [];
    for (let i = 0; i < 3; i += 1) created.push(await createWithLostHandOff(infra, oneOff(1500)));

    const worker = await start(engine);

    await expectEachRanOnce(
      worker,
      created.map((c) => c.runId),
    );
    expect(worker.logger.byEvent("resync.completed")[0]?.fields).toMatchObject({
      trigger: "startup",
      handedOff: 3,
    });
  });

  it("executes runs whose deliveries were wiped from the engine's own state", async () => {
    await infra.reset();
    const before = await start(engine);
    const created = [];
    for (let i = 0; i < 3; i += 1) created.push(await before.create(oneOff(4000)));
    await stop(before);
    await wipeEngineState(engine);

    const after = await start(engine);

    await expectEachRanOnce(
      after,
      created.map((c) => c.runId),
    );
  });

  it("repairs a recurring schedule whose pending run was deleted, and runs the new occurrence", async () => {
    await infra.reset();
    const { scheduleId, runId } = await createWithLostHandOff(infra, {
      type: "FILE_READ",
      payload: SAMPLE_PAYLOADS.FILE_READ,
      cronExpr: "* * * * *",
    });
    await infra.prisma.taskRun.delete({ where: { id: runId } });

    const worker = await start(engine);

    await expect
      .poll(() => worker.logger.byEvent("resync.completed")[0]?.fields.repaired, { timeout: 10_000 })
      .toBe(1);
    const repaired = await infra.prisma.taskRun.findFirstOrThrow({ where: { scheduleId } });
    expect(repaired.status).toBe("pending");
    expect(repaired.scheduledAt.getTime()).toBeGreaterThan(Date.now() - 1000);
    // The next whole minute: at most 60 s away.
    await expectEachRanOnce(worker, [repaired.id], 75_000);
  }, 90_000);
});

describe.each([
  ["bullmq", "db"],
  ["db", "bullmq"],
] as const)("resync on an engine switch: %s → %s", (from, to) => {
  it("executes, on the new engine, the runs handed off to the old one", async () => {
    await infra.reset();
    const before = await start(from);
    const created = [];
    for (let i = 0; i < 3; i += 1) created.push(await before.create(oneOff(4000)));
    await stop(before);

    const after = await start(to);

    await expectEachRanOnce(
      after,
      created.map((c) => c.runId),
    );
  });
});

describe.each(ENGINES)("startup resync never blocks delivery (FR-029): %s engine", (engine) => {
  const SEEDED = 2000;

  it(`a run due 3 s after start starts within 5 s while ${SEEDED} runs are being handed off`, async () => {
    await infra.reset();
    // 2 000 one-off runs due 10–12 s from now: inside the lookahead (2 × 60 s), handed off by resync.
    const firstDue = new Date(Date.now() + 10_000).toISOString();
    await infra.prisma.$executeRawUnsafe(`
      WITH s AS (
        INSERT INTO schedules (id, type, payload, schedule_at, status, max_attempts, timeout_ms,
                               origin_correlation_id, version, created_at, updated_at)
        SELECT gen_random_uuid(), 'FILE_READ', '${JSON.stringify(SAMPLE_PAYLOADS.FILE_READ)}'::jsonb,
               '${firstDue}'::timestamptz + g * interval '1 millisecond', 'active', 3, 10000,
               'corr-seed', 0, now(), now()
        FROM generate_series(1, ${SEEDED}) AS g
        RETURNING id, schedule_at
      )
      INSERT INTO task_runs (id, schedule_id, scheduled_at, next_attempt_at, status, attempt_count,
                             version, created_at, updated_at)
      SELECT gen_random_uuid(), id, schedule_at, schedule_at, 'pending', 0, 0, now(), now() FROM s`);

    const worker = await start(engine);
    const { runId } = await worker.create(oneOff(3000));
    const resyncStillRunning = worker.logger.byEvent("resync.completed").length === 0;

    await worker.waitForRunStatus(runId, ["success", "failed"]);
    const [attempt] = await worker.attempts(runId);
    expect(attempt?.lagMs).toBeLessThan(5000);
    console.info(
      `[${engine}] lag ${attempt?.lagMs} ms; resync still running at creation: ${resyncStillRunning}`,
    );

    await expect
      .poll(() => worker.logger.byEvent("resync.completed")[0]?.fields.handedOff, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(SEEDED);
    await expect
      .poll(async () => infra.prisma.taskRun.count({ where: { status: "success", attemptCount: 1 } }), {
        timeout: 90_000,
        interval: 500,
      })
      .toBe(SEEDED + 1);
    expect(await infra.prisma.runAttempt.count()).toBe(SEEDED + 1);
  }, 150_000);
});
