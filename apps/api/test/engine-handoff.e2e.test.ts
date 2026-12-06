// 003 T055 — FR-005: with the real engine bound by SCHEDULER_ENGINE, create / pause / resume reach
// the engine's own store: a delayed BullMQ job `${runId}-a1`, or a `scheduler_jobs` row.
import { createRedisClient, TASK_RUNS_QUEUE, type Redis } from "@sta/infrastructure";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

interface Delivery {
  readonly dueAt: string;
  readonly correlationId: string;
}

/** Reads one engine's delivery for attempt 1 of a run, or `null` when there is none. */
type Probe = (runId: string) => Promise<Delivery | null>;

let db: E2eDatabase;
let redisContainer: StartedRedisContainer;
let redis: Redis;

beforeAll(async () => {
  [db, redisContainer] = await Promise.all([
    startE2eDatabase(),
    new RedisContainer("redis:7-alpine").start(),
  ]);
  redis = createRedisClient({ redisUrl: redisContainer.getConnectionUrl(), connectTimeoutMs: 2000 });
  await redis.connect();
});

afterAll(async () => {
  redis?.disconnect();
  await Promise.all([db?.stop(), redisContainer?.stop()]);
});

const bullmqProbe: Probe = async (runId) => {
  const jobId = `${runId}-a1`;
  const raw = await redis.hgetall(`bull:${TASK_RUNS_QUEUE}:${jobId}`);
  if (!raw.data) return null;
  const inDelayed = await redis.zscore(`bull:${TASK_RUNS_QUEUE}:delayed`, jobId);
  expect(inDelayed).not.toBeNull();
  const data = JSON.parse(raw.data) as Delivery;
  return { dueAt: data.dueAt, correlationId: data.correlationId };
};

const dbProbe: Probe = async (runId) => {
  const rows = await db.prisma.$queryRaw<{ due_at: Date; correlation_id: string }[]>`
    SELECT due_at, correlation_id FROM scheduler_jobs WHERE run_id = ${runId} AND attempt_no = 1`;
  const row = rows[0];
  return row ? { dueAt: row.due_at.toISOString(), correlationId: row.correlation_id } : null;
};

const engines = [
  { engine: "bullmq" as const, probe: bullmqProbe },
  { engine: "db" as const, probe: dbProbe },
];

describe.each(engines)("engine hand-off from the api: $engine (FR-005)", ({ engine, probe }) => {
  let testApp: TestApp;

  beforeAll(async () => {
    await db.prisma.$executeRawUnsafe(
      "TRUNCATE imported_records, uploaded_files, scheduler_jobs, run_attempts, task_runs, schedules",
    );
    testApp = await createTestApp({
      config: {
        databaseUrl: db.databaseUrl,
        schedulerEngine: engine,
        redisUrl: redisContainer.getConnectionUrl(),
      },
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it("create hands off attempt 1 at the run's due time with the request's correlation id; pause withdraws it; resume restores it", async () => {
    const dueAt = new Date(Date.now() + 3_600_000);
    dueAt.setMilliseconds(0);
    const correlationId = `corr-handoff-${engine}`;

    const created = await testApp.http
      .post("/api/schedules")
      .set("X-Correlation-Id", correlationId)
      .send({ type: "FILE_READ", payload: { path: "a.csv" }, scheduleAt: dueAt.toISOString() });
    expect(created.status).toBe(201);
    const scheduleId = (created.body as { id: string }).id;
    const run = await db.prisma.taskRun.findFirstOrThrow({ where: { scheduleId } });

    expect(await probe(run.id)).toEqual({ dueAt: dueAt.toISOString(), correlationId });

    expect((await testApp.http.patch(`/api/schedules/${scheduleId}/pause`)).status).toBe(200);
    expect(await probe(run.id)).toBeNull();

    const resumed = await testApp.http
      .patch(`/api/schedules/${scheduleId}/resume`)
      .set("X-Correlation-Id", `${correlationId}-resume`);
    expect(resumed.status).toBe(200);
    expect(await probe(run.id)).toEqual({
      dueAt: dueAt.toISOString(),
      correlationId: `${correlationId}-resume`,
    });
  });
});
