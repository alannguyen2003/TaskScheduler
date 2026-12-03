import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { CORRELATION_CONTEXT, HEALTH_INDICATORS, LOGGER } from "@sta/application";
import { InMemoryLogger, StubHealthIndicator } from "@sta/application/testing";
import { AlsCorrelationContext, PinoLogger, type WorkerConfig } from "@sta/infrastructure";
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

  // T081 — lifecycle records in the real log format, inside correlation scopes (US5, FR-025).
  it("emits every lifecycle event as service worker with a correlation id; startup shares one id", async () => {
    const lines: string[] = [];
    const context = new AlsCorrelationContext();
    const logger = new PinoLogger({
      service: "worker",
      level: "debug",
      getCorrelationId: () => context.currentId(),
      destination: { write: (line: string) => void lines.push(line) },
    });
    const app = await Test.createTestingModule({ imports: [WorkerModule.forRoot(config)] })
      .overrideProvider(LOGGER)
      .useValue(logger)
      .overrideProvider(CORRELATION_CONTEXT)
      .useValue(context)
      .overrideProvider(HEALTH_INDICATORS)
      .useValue([new StubHealthIndicator("database", "up"), new StubHealthIndicator("engine", "up")])
      .compile();

    const handle = await startWorker(app, config, { version: "1.2.3" }, testDeps());
    await handle.shutdown("SIGTERM");

    const records = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const byEvent = (event: string) => records.find((record) => record.event === event);
    for (const event of ["app.starting", "app.ready", "app.shutdown_started", "app.shutdown_completed"]) {
      const record = byEvent(event);
      expect(record, event).toBeDefined();
      expect(record?.service, event).toBe("worker");
      expect(typeof record?.correlationId === "string" && record.correlationId !== "", event).toBe(true);
    }
    expect(byEvent("app.starting")?.correlationId).toBe(byEvent("app.ready")?.correlationId);
    expect(byEvent("app.shutdown_started")?.correlationId).toBe(
      byEvent("app.shutdown_completed")?.correlationId,
    );
    expect(byEvent("app.shutdown_started")?.correlationId).not.toBe(byEvent("app.starting")?.correlationId);
    expect(byEvent("app.starting")).toMatchObject({ engine: "db", nodeEnv: "test", version: "1.2.3" });
    expect(byEvent("app.shutdown_started")).toMatchObject({ signal: "SIGTERM" });
    expect(byEvent("app.shutdown_completed")).toMatchObject({ forced: false });
  });

  // T091 — an error that escapes everything: fatal log, graceful shutdown, exit 1.
  it("shuts down with exit 1 after an uncaught exception", async () => {
    const { app, logger } = await workerWith("up", "up");
    const processLike = new EventEmitter();
    const exited = new Promise<number>((resolve) => {
      void startWorker(
        app,
        config,
        { version: "1.2.3" },
        {
          processLike,
          exit: resolve,
          heartbeatWriter: memoryWriter,
        },
      ).then(() => processLike.emit("uncaughtException", new Error("escaped")));
    });

    expect(await exited).toBe(1);
    expect(logger.byEvent("process.uncaught_exception")[0]?.level).toBe("fatal");
    expect(logger.byEvent("app.shutdown_started")[0]?.fields).toMatchObject({ signal: "uncaughtException" });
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
