// T051 — BullMqScheduler against a real Redis: the engine contract E1–E13 plus 002's producer
// contract P1–P6 (Constitution IV, SC-008). Each store gets its own key prefix.
import { describeSchedulerEngineContract, InMemoryLogger } from "@sta/application/testing";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { Redis } from "ioredis";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { dockerStart, dockerStop, freePort, untilSucceeds } from "../../health/test-support.js";
import { SystemClock } from "../../time/system-clock.js";
import { BullMqScheduler, jobIdOf, TASK_RUNS_QUEUE } from "./bullmq-scheduler.js";

const LOCK_MS = 2000;
const STALLED_INTERVAL_MS = 1000;

let container: StartedRedisContainer;
let redisUrl: string;
let prefixCounter = 0;
const clock = new SystemClock();
const made: BullMqScheduler[] = [];

beforeAll(async () => {
  const port = await freePort();
  container = await new RedisContainer("redis:7-alpine")
    .withExposedPorts({ container: 6379, host: port })
    .start();
  redisUrl = container.getConnectionUrl();
});

afterEach(async () => {
  for (const engine of made.splice(0)) await engine.close();
});

afterAll(async () => {
  await container?.stop();
});

function engine(prefix: string, concurrency: number): BullMqScheduler {
  const created = new BullMqScheduler({
    redisUrl,
    clock,
    logger: new InMemoryLogger(),
    concurrency,
    prefix,
    lockDurationMs: LOCK_MS,
    stalledIntervalMs: STALLED_INTERVAL_MS,
  });
  made.push(created);
  return created;
}

async function redisAcceptsConnections(): Promise<void> {
  await untilSucceeds(async () => {
    const probe = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 0 });
    try {
      await probe.connect();
      await probe.ping();
    } finally {
      probe.disconnect();
    }
  }, 60_000);
}

describeSchedulerEngineContract({ describe, it, expect }, "BullMqScheduler", {
  clock,
  toleranceMs: 500,
  // The lock expires, then the survivor's next stall check re-queues the job.
  redeliveryAfterCrashMs: LOCK_MS + STALLED_INTERVAL_MS,
  store: () => {
    prefixCounter += 1;
    const prefix = `contract${prefixCounter}`;
    return Promise.resolve({
      make: ({ concurrency }) => Promise.resolve(engine(prefix, concurrency)),
      crash: (crashed) => (crashed as BullMqScheduler).abandon(),
    });
  },
  outage: async () => {
    await dockerStop(container.getId());
    return {
      restore: async () => {
        await dockerStart(container.getId());
        await redisAcceptsConnections();
      },
    };
  },
});

describe("BullMqScheduler job layout (research R11)", () => {
  it("adds one delayed job `${runId}-a${attempt}` with attempts 1 and no BullMQ retry", async () => {
    prefixCounter += 1;
    const prefix = `layout${prefixCounter}`;
    const producer = engine(prefix, 1);
    await producer.scheduleRun({
      runId: "run-x",
      attempt: 2,
      dueAt: new Date(Date.now() + 60_000),
      correlationId: "corr-x",
    });

    const redis = new Redis(redisUrl);
    try {
      const raw = await redis.hgetall(`${prefix}:${TASK_RUNS_QUEUE}:${jobIdOf("run-x", 2)}`);
      const opts = JSON.parse(raw.opts ?? "{}") as { attempts?: number; backoff?: unknown };
      const data = JSON.parse(raw.data ?? "{}") as Record<string, unknown>;
      expect(opts.attempts).toBe(1);
      expect(opts.backoff).toBeUndefined();
      expect(data).toMatchObject({ runId: "run-x", attempt: 2, correlationId: "corr-x" });
      expect(await redis.zcard(`${prefix}:${TASK_RUNS_QUEUE}:delayed`)).toBe(1);
    } finally {
      redis.disconnect();
    }
  });
});

// 003 T099 — the engine's own log records (contracts/logging.md).
describe("BullMqScheduler log records", () => {
  it("logs engine.redelivery_scheduled (warn) for a rejected handler, and engine.stopped (info) on stop", async () => {
    const logger = new InMemoryLogger();
    const consumer = new BullMqScheduler({
      redisUrl,
      clock,
      logger,
      concurrency: 1,
      prefix: "logs",
      lockDurationMs: LOCK_MS,
      stalledIntervalMs: STALLED_INTERVAL_MS,
    });
    made.push(consumer);
    await consumer.scheduleRun({
      runId: "log-run",
      attempt: 2,
      dueAt: clock.now(),
      correlationId: "corr-log",
    });
    await consumer.start(() => Promise.reject(new Error("handler failed")));

    await expect.poll(() => logger.byEvent("engine.redelivery_scheduled").length, { timeout: 5000 }).toBe(1);
    await consumer.stop({ drainMs: 1000 });

    const redelivery = logger.byEvent("engine.redelivery_scheduled")[0];
    expect(redelivery).toMatchObject({
      level: "warn",
      fields: { scheduleId: null, runId: "log-run", attempt: 2, engine: "bullmq" },
    });
    expect(redelivery?.fields).toHaveProperty("err");
    expect(logger.byEvent("engine.stopped")).toMatchObject([
      { level: "info", fields: { engine: "bullmq", drained: true, abandoned: 0 } },
    ]);
  });
});
