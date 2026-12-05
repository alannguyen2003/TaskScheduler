// 003 T089 — SC-001: at default settings and under the concurrency cap, both engines start
// deliveries on time: p95 start delay ≤ 2 s, max ≤ 5 s, and never before the due time.
import type { DeliveryHandler, SchedulerEngine } from "@sta/application";
import { InMemoryLogger } from "@sta/application/testing";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UuidV7IdGenerator } from "../ids/uuid-v7-id-generator.js";
import { createPrismaClient, type PrismaClient } from "../persistence/prisma/prisma-client.factory.js";
import { migrate } from "../persistence/prisma/test-database.js";
import { SystemClock } from "../time/system-clock.js";
import { BullMqScheduler } from "./bullmq/bullmq-scheduler.js";
import { DbPollingScheduler } from "./db-polling/db-polling-scheduler.js";

// Defaults from contracts/configuration.md.
const WORKER_CONCURRENCY = 5;
const DB_POLL_INTERVAL_MS = 1000;
const DB_LEASE_MS = 60_000;

const DELIVERIES = 200;
const SPACING_MS = 100; // 10 per second, each handled in ~10 ms: well under the cap of 5
const FIRST_DUE_IN_MS = 5000; // every hand-off is made before the first one is due
const WORK_MS = 10;

let postgres: StartedPostgreSqlContainer;
let redis: StartedRedisContainer;
let prisma: PrismaClient;
const clock = new SystemClock();

beforeAll(async () => {
  [postgres, redis] = await Promise.all([
    new PostgreSqlContainer("postgres:17-alpine").start(),
    new RedisContainer("redis:7-alpine").start(),
  ]);
  await migrate(postgres.getConnectionUri());
  prisma = createPrismaClient({ databaseUrl: postgres.getConnectionUri(), connectionTimeoutMs: 2000 });
});

afterAll(async () => {
  await prisma?.$disconnect();
  await Promise.all([postgres?.stop(), redis?.stop()]);
});

const engines: Record<string, () => SchedulerEngine & { close?: () => Promise<void> }> = {
  bullmq: () =>
    new BullMqScheduler({
      redisUrl: redis.getConnectionUrl(),
      clock,
      logger: new InMemoryLogger(),
      concurrency: WORKER_CONCURRENCY,
    }),
  db: () =>
    new DbPollingScheduler({
      prisma,
      clock,
      ids: new UuidV7IdGenerator(),
      logger: new InMemoryLogger(),
      concurrency: WORKER_CONCURRENCY,
      pollIntervalMs: DB_POLL_INTERVAL_MS,
      leaseMs: DB_LEASE_MS,
    }),
};

const percentile = (sorted: readonly number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? NaN;

describe.each(Object.keys(engines))("start-delay sample: %s engine (SC-001)", (name) => {
  it(`starts ${DELIVERIES} deliveries with p95 ≤ 2 s, max ≤ 5 s, none early`, async () => {
    const engine = engines[name]!();
    const delays: number[] = [];
    const seen = new Set<string>();
    const handler: DeliveryHandler = async (delivery) => {
      delays.push(Date.now() - delivery.dueAt.getTime());
      seen.add(delivery.runId);
      await new Promise((resolve) => setTimeout(resolve, WORK_MS));
    };

    const start = Date.now() + FIRST_DUE_IN_MS;
    for (let i = 0; i < DELIVERIES; i += 1) {
      await engine.scheduleRun({
        runId: `timing-${name}-${i}`,
        attempt: 1,
        dueAt: new Date(start + i * SPACING_MS),
        correlationId: "corr-timing",
      });
    }
    expect(Date.now()).toBeLessThan(start);
    await engine.start(handler);

    try {
      await expect
        .poll(() => seen.size, { timeout: FIRST_DUE_IN_MS + DELIVERIES * SPACING_MS + 15_000, interval: 250 })
        .toBe(DELIVERIES);
    } finally {
      await engine.stop({ drainMs: 2000 });
      await engine.close?.();
    }

    const sorted = [...delays].sort((a, b) => a - b);
    const sample = {
      n: sorted.length,
      min: sorted[0],
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      max: sorted.at(-1),
    };
    console.info(`[${name}] start delay (ms): ${JSON.stringify(sample)}`);
    expect(sorted).toHaveLength(DELIVERIES);
    expect(sorted[0]).toBeGreaterThanOrEqual(0);
    expect(sample.p95).toBeLessThanOrEqual(2000);
    expect(sample.max).toBeLessThanOrEqual(5000);
  }, 90_000);
});
