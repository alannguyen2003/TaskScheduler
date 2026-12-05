// T049 — DbPollingScheduler against a real PostgreSQL with every migration applied: the engine
// contract E1–E13 plus 002's producer contract P1–P6 (Constitution IV, SC-008).
import { describeSchedulerEngineContract, InMemoryLogger } from "@sta/application/testing";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dockerStart, dockerStop, freePort, untilSucceeds } from "../../health/test-support.js";
import { UuidV7IdGenerator } from "../../ids/uuid-v7-id-generator.js";
import { createPrismaClient, type PrismaClient } from "../../persistence/prisma/prisma-client.factory.js";
import { migrate } from "../../persistence/prisma/test-database.js";
import { SystemClock } from "../../time/system-clock.js";
import { DbPollingScheduler } from "./db-polling-scheduler.js";

const POLL_MS = 100;
const LEASE_MS = 2000;

let container: StartedPostgreSqlContainer;
let databaseUrl: string;
let prisma: PrismaClient;
const clock = new SystemClock();
const ids = new UuidV7IdGenerator();

beforeAll(async () => {
  const port = await freePort();
  container = await new PostgreSqlContainer("postgres:17-alpine")
    .withExposedPorts({ container: 5432, host: port })
    .start();
  databaseUrl = container.getConnectionUri();
  await migrate(databaseUrl);
  prisma = createPrismaClient({ databaseUrl, connectionTimeoutMs: 2000 });
});

afterAll(async () => {
  await prisma?.$disconnect();
  await container?.stop();
});

function engine(concurrency: number): DbPollingScheduler {
  return new DbPollingScheduler({
    prisma,
    clock,
    ids,
    logger: new InMemoryLogger(),
    concurrency,
    pollIntervalMs: POLL_MS,
    leaseMs: LEASE_MS,
  });
}

async function postgresAcceptsConnections(): Promise<void> {
  await untilSucceeds(async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    await client.end();
  }, 60_000);
}

describeSchedulerEngineContract({ describe, it, expect }, "DbPollingScheduler", {
  clock,
  toleranceMs: POLL_MS + 500,
  redeliveryAfterCrashMs: LEASE_MS,
  store: async () => {
    await prisma.$executeRawUnsafe("TRUNCATE scheduler_jobs");
    return {
      make: ({ concurrency }) => Promise.resolve(engine(concurrency)),
      crash: (crashed) => {
        (crashed as DbPollingScheduler).abandon();
        return Promise.resolve();
      },
    };
  },
  outage: async () => {
    await dockerStop(container.getId());
    return {
      restore: async () => {
        await dockerStart(container.getId());
        await postgresAcceptsConnections();
      },
    };
  },
});

describe("DbPollingScheduler bookkeeping (research R12)", () => {
  it("leaves a row leased by a consumer alone on upsert and withdrawal", async () => {
    await prisma.$executeRawUnsafe("TRUNCATE scheduler_jobs");
    const consumer = engine(1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    await consumer.start(async () => {
      calls += 1;
      await gate;
    });
    const dueAt = new Date(Date.now() - 1000);
    await consumer.scheduleRun({ runId: "leased", attempt: 1, dueAt, correlationId: "c" });
    await untilSucceeds(
      () => (calls === 1 ? Promise.resolve() : Promise.reject(new Error("wait"))),
      5000,
      25,
    );

    await consumer.scheduleRun({
      runId: "leased",
      attempt: 1,
      dueAt: new Date(Date.now() + 60_000),
      correlationId: "c2",
    });
    await consumer.unscheduleRun("leased");
    const rows = await prisma.$queryRaw<{ due_at: Date; locked_by: string | null }[]>`
      SELECT due_at, locked_by FROM scheduler_jobs WHERE run_id = 'leased'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.locked_by).not.toBeNull();
    expect(rows[0]?.due_at.getTime()).toBe(dueAt.getTime());

    release();
    await consumer.stop({ drainMs: 2000 });
    const left = await prisma.$queryRaw<unknown[]>`SELECT 1 FROM scheduler_jobs WHERE run_id = 'leased'`;
    expect(left).toHaveLength(0);
  });
});

// 003 T099 — the engine's own log records (contracts/logging.md).
describe("DbPollingScheduler log records", () => {
  it("logs engine.redelivery_scheduled (warn) for a rejected handler, and engine.stopped (info) on stop", async () => {
    await prisma.$executeRawUnsafe("TRUNCATE scheduler_jobs");
    const logger = new InMemoryLogger();
    const consumer = new DbPollingScheduler({
      prisma,
      clock,
      ids,
      logger,
      concurrency: 1,
      pollIntervalMs: POLL_MS,
      leaseMs: LEASE_MS,
    });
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
      fields: { scheduleId: null, runId: "log-run", attempt: 2, engine: "db" },
    });
    expect(redelivery?.fields).toHaveProperty("err");
    expect(logger.byEvent("engine.stopped")).toMatchObject([
      { level: "info", fields: { engine: "db", drained: true, abandoned: 0 } },
    ]);
  });
});
