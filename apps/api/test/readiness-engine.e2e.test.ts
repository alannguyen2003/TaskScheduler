// 003 T087 — FR-035: the `engine` readiness check is the active engine's own `check`. With the
// engine's backing store down, /ready answers 503 naming the engine, while creating a schedule
// still answers 201 (the hand-off failure is logged and resync recovers it later).
import { ErrorEnvelopeSchema, ReadinessResponseSchema } from "@sta/contracts";
import type { EngineName } from "@sta/application";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { dockerStart, dockerStop, freePort } from "./support/outage.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

let db: E2eDatabase;
let redis: StartedRedisContainer;

beforeAll(async () => {
  const [pgPort, redisPort] = await Promise.all([freePort(), freePort()]);
  [db, redis] = await Promise.all([
    startE2eDatabase({ hostPort: pgPort }),
    new RedisContainer("redis:7-alpine").withExposedPorts({ container: 6379, host: redisPort }).start(),
  ]);
});

afterAll(async () => {
  await Promise.all([db?.stop(), redis?.stop()]);
});

/** The container the engine depends on: Redis for `bullmq`, PostgreSQL for `db`. */
const backingStore = (engine: EngineName) => (engine === "bullmq" ? redis.getId() : db.container.getId());

describe.each<EngineName>(["bullmq", "db"])("readiness of the %s engine (FR-035)", (engine) => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({
      config: {
        databaseUrl: db.databaseUrl,
        schedulerEngine: engine,
        redisUrl: redis.getConnectionUrl(),
        readinessCheckTimeoutMs: 1000,
      },
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  const ready = () => testApp.http.get("/ready");

  it("is ready with the engine's check ok", async () => {
    const response = await ready();

    expect(response.status).toBe(200);
    expect(ReadinessResponseSchema.parse(response.body).checks.engine).toEqual({
      name: engine,
      status: "ok",
    });
  });

  it("is not ready while the backing store is down, and ready again once it is back", async () => {
    await dockerStop(backingStore(engine));
    try {
      const down = await ready();
      expect(down.status).toBe(503);
      expect(ErrorEnvelopeSchema.parse(down.body).error.details).toContainEqual({
        path: "checks.engine",
        message: `down (engine: ${engine})`,
      });

      if (engine === "bullmq") {
        // The database is up: the schedule is stored, its hand-off fails and is logged.
        const created = await testApp.http.post("/api/schedules").send({
          type: "FILE_READ",
          payload: { path: "a.csv" },
          scheduleAt: new Date(Date.now() + 3_600_000).toISOString(),
        });
        expect(created.status).toBe(201);
        const scheduleId = (created.body as { id: string }).id;
        const run = await db.prisma.taskRun.findFirstOrThrow({ where: { scheduleId } });
        expect(run.status).toBe("pending");
        expect(
          testApp
            .logs()
            .some((record) => record.event === "schedule.handoff_failed" && record.runId === run.id),
        ).toBe(true);
      }
    } finally {
      await dockerStart(backingStore(engine));
    }

    await expect.poll(async () => (await ready()).status, { timeout: 30_000, interval: 500 }).toBe(200);
  }, 60_000);
});
