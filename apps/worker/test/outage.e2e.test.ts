// 003 T090 — FR-036: a dependency outage never takes the worker down. While PostgreSQL or Redis
// is stopped for 5 s around a run's due time the worker logs what failed and keeps going; after
// the restore the run executes once, with exactly one attempt.
import { SAMPLE_PAYLOADS } from "@sta/application/testing";
import type { EngineName } from "@sta/application";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { dockerStart, dockerStop } from "../../api/test/support/outage.js";
import {
  startHarnessWorker,
  startWorkerInfra,
  type HarnessWorker,
  type WorkerInfra,
} from "./support/worker-harness.js";

const OUTAGE_MS = 5000;

let infra: WorkerInfra;
let worker: HarnessWorker | undefined;

beforeAll(async () => {
  infra = await startWorkerInfra();
});

afterEach(async () => {
  await worker?.stop();
  worker = undefined;
});

afterAll(async () => {
  await infra?.stop();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function postgresIsBack(): Promise<void> {
  await expect
    .poll(
      async () => {
        try {
          await infra.prisma.$queryRaw`SELECT 1`;
          return true;
        } catch {
          return false;
        }
      },
      { timeout: 30_000, interval: 250 },
    )
    .toBe(true);
}

/**
 * Creates a run due in 2 s, stops `service` 1 s before it is due, keeps it down for 5 s, starts
 * it again, and returns the run once it has ended.
 */
async function runThroughOutage(engine: EngineName, service: "postgres" | "redis") {
  await infra.reset();
  worker = await startHarnessWorker(infra, { engine });
  const { runId } = await worker.create({
    type: "FILE_READ",
    payload: SAMPLE_PAYLOADS.FILE_READ,
    scheduleAt: new Date(Date.now() + 2000),
  });
  const container = service === "postgres" ? infra.postgres : infra.redis;

  await sleep(1000);
  await dockerStop(container.getId());
  try {
    await sleep(OUTAGE_MS);
  } finally {
    await dockerStart(container.getId());
  }
  if (service === "postgres") await postgresIsBack();

  const run = await worker.waitForRunStatus(runId, ["success", "failed"], 45_000);
  return { runId, run, worker };
}

/** The worker stayed up: no process-level failure was reported, and the run ran exactly once. */
/** `engine.error` as contracts/logging.md defines it: warn, with the engine and the error. */
function expectEngineErrors(current: HarnessWorker, engine: EngineName): void {
  const errors = current.logger.byEvent("engine.error");
  expect(errors.length).toBeGreaterThan(0);
  expect(errors[0]).toMatchObject({ level: "warn", fields: { engine } });
  expect(errors[0]?.fields).toHaveProperty("err");
}

async function expectRanOnce(current: HarnessWorker, runId: string, status: string): Promise<void> {
  expect(status).toBe("success");
  expect(await current.attempts(runId)).toHaveLength(1);
  expect(current.logger.entries.filter((entry) => entry.event.startsWith("process."))).toEqual([]);
}

describe("worker through dependency outages (FR-036)", () => {
  it("db engine, PostgreSQL down: the polling loop logs engine.error, no delivery reaches ExecuteRun", async () => {
    const { runId, run, worker: current } = await runThroughOutage("db", "postgres");

    expectEngineErrors(current, "db");
    expect(current.logger.byEvent("run.handling_failed")).toEqual([]);
    await expectRanOnce(current, runId, run.status);
  }, 90_000);

  it("bullmq engine, PostgreSQL down: loading fails, run.handling_failed then a redelivery", async () => {
    const { runId, run, worker: current } = await runThroughOutage("bullmq", "postgres");

    const failed = current.logger.byEvent("run.handling_failed").filter((e) => e.fields.runId === runId);
    expect(failed.length).toBeGreaterThan(0);
    expect(failed[0]?.fields).toMatchObject({ stage: "load", scheduleId: null });
    const redelivery = current.logger
      .byEvent("engine.redelivery_scheduled")
      .filter((e) => e.fields.runId === runId);
    expect(redelivery.length).toBeGreaterThan(0);
    const events = current.logger.entries.map((entry) => entry.event);
    expect(events.indexOf("engine.redelivery_scheduled")).toBeGreaterThan(
      events.indexOf("run.handling_failed"),
    );
    await expectRanOnce(current, runId, run.status);
  }, 90_000);

  it("bullmq engine, Redis down: engine.error is logged and the delayed job is delivered after restore", async () => {
    const { runId, run, worker: current } = await runThroughOutage("bullmq", "redis");

    expectEngineErrors(current, "bullmq");
    await expectRanOnce(current, runId, run.status);
  }, 90_000);
});
