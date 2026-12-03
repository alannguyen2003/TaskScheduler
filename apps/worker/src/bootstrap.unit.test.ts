import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { HEALTH_INDICATORS, LOGGER } from "@sta/application";
import { InMemoryLogger, StubHealthIndicator } from "@sta/application/testing";
import type { WorkerConfig } from "@sta/infrastructure";
import { describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { startWorker, type WorkerDeps } from "./bootstrap.js";
import type { HeartbeatWriter } from "./lifecycle/heartbeat.js";
import { WorkerModule } from "./worker.module.js";

const config: WorkerConfig = Object.freeze({
  nodeEnv: "test",
  logLevel: "debug",
  logPretty: false,
  databaseUrl: "postgresql://x:y@127.0.0.1:1/db",
  schedulerEngine: "db",
  redisUrl: undefined,
  readinessCheckTimeoutMs: 300,
  shutdownGraceMs: 10_000,
  heartbeatFile: "/tmp/sta-test.heartbeat",
});

const memoryWriter: HeartbeatWriter = { write: () => Promise.resolve(), remove: () => Promise.resolve() };
const testDeps = (): WorkerDeps => ({
  processLike: new EventEmitter(),
  exit: () => undefined,
  heartbeatWriter: memoryWriter,
});

async function workerWith(database: StubHealthIndicator["mode"], engine: StubHealthIndicator["mode"]) {
  const logger = new InMemoryLogger();
  const app = await Test.createTestingModule({ imports: [WorkerModule.forRoot(config)] })
    .overrideProvider(LOGGER)
    .useValue(logger)
    .overrideProvider(HEALTH_INDICATORS)
    .useValue([new StubHealthIndicator("database", database), new StubHealthIndicator("engine", engine)])
    .compile();
  return { app, logger };
}

// Compiling the Nest module (DI graph + Prisma client construction) takes ~1 s alone but can
// exceed the 5 s default when the whole suite runs in parallel; assertions are unaffected.
describe("startWorker readiness probe (T054)", { timeout: 20_000 }, () => {
  it("logs app.starting then app.ready with the configured engine and each dependency's status", async () => {
    const { app, logger } = await workerWith("up", "down");

    const handle = await startWorker(app, config, { version: "1.2.3" }, testDeps());

    expect(logger.entries.map((entry) => entry.event)).toEqual(
      expect.arrayContaining(["app.starting", "app.ready"]),
    );
    expect(logger.byEvent("app.ready")[0]?.fields).toMatchObject({
      engine: "db",
      dependencies: { database: "ok", engine: "down" },
    });
    await handle.shutdown("test");
  });

  it("still starts when every dependency is down (reports, does not crash)", async () => {
    const { app, logger } = await workerWith("down", "down");

    const handle = await startWorker(app, config, { version: "1.2.3" }, testDeps());
    expect(logger.byEvent("app.ready")[0]?.fields).toMatchObject({
      dependencies: { database: "down", engine: "down" },
    });
    await handle.shutdown("test");
  });
});
