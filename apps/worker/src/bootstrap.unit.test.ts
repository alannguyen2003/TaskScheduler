import "reflect-metadata";
import { Test } from "@nestjs/testing";
import {
  CLOCK,
  CORRELATION_CONTEXT,
  HEALTH_INDICATORS,
  LOGGER,
  ExecuteRun,
  RecoverStalledRuns,
  ResyncScheduler,
  SCHEDULER_ENGINE,
  type ResyncTrigger,
  type DeliveryHandler,
  type ScheduledDelivery,
  type SchedulerEngine,
} from "@sta/application";
import { FakeClock, InMemoryLogger, StubHealthIndicator } from "@sta/application/testing";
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
  workerConcurrency: 5,
  retryBaseDelayMs: 2000,
  retryMaxDelayMs: 60_000,
  stallGraceMs: 30_000,
  resyncIntervalMs: 60_000,
  misfirePolicy: "fire_once",
  misfireThresholdMs: 60_000,
  dbPollIntervalMs: 1000,
  dbLeaseMs: 60_000,
  filesBaseDir: "/data/files",
  uploadsDir: "/data/uploads",
  maxUploadMb: 10,
  smtpHost: "localhost",
  smtpPort: 1025,
  smtpFrom: "scheduler@local.test",
});

/** Records the lifecycle calls the bootstrap makes, in order, into a shared journal. */
class RecordingEngine implements SchedulerEngine {
  readonly name = "db" as const;
  handler: DeliveryHandler | undefined;

  constructor(private readonly journal: string[] = []) {}

  scheduleRun(_delivery: ScheduledDelivery): Promise<void> {
    return Promise.resolve();
  }

  unscheduleRun(_runId: string): Promise<void> {
    return Promise.resolve();
  }

  start(handler: DeliveryHandler): Promise<void> {
    this.handler = handler;
    this.journal.push("engine.start");
    return Promise.resolve();
  }

  stop(options: { readonly drainMs: number }): Promise<void> {
    this.journal.push(`engine.stop(${options.drainMs})`);
    return Promise.resolve();
  }

  check(_signal: AbortSignal): Promise<void> {
    return Promise.resolve();
  }
}

/** Stands in for `ResyncScheduler`: records each pass with its trigger and correlation id. */
class FakeResync {
  readonly passes: { trigger: ResyncTrigger; correlationId: string | undefined }[] = [];

  constructor(
    private readonly journal: string[] = [],
    private readonly correlation?: { currentId(): string | undefined },
  ) {}

  execute(trigger: ResyncTrigger): Promise<{ handedOff: number; repaired: number }> {
    this.passes.push({ trigger, correlationId: this.correlation?.currentId() });
    this.journal.push(`resync(${trigger})`);
    return Promise.resolve({ handedOff: 0, repaired: 0 });
  }
}

/** Stands in for `RecoverStalledRuns`. */
class FakeRecovery {
  passes = 0;

  constructor(private readonly journal: string[] = []) {}

  execute(): Promise<{ recovered: number }> {
    this.passes += 1;
    this.journal.push("recovery");
    return Promise.resolve({ recovered: 0 });
  }
}

const memoryWriter: HeartbeatWriter = { write: () => Promise.resolve(), remove: () => Promise.resolve() };
const testDeps = (): WorkerDeps => ({
  processLike: new EventEmitter(),
  exit: () => undefined,
  heartbeatWriter: memoryWriter,
});

async function workerWith(
  database: StubHealthIndicator["mode"],
  engine: StubHealthIndicator["mode"],
  schedulerEngine: SchedulerEngine = new RecordingEngine(),
) {
  const logger = new InMemoryLogger();
  const app = await Test.createTestingModule({ imports: [WorkerModule.forRoot(config)] })
    .overrideProvider(LOGGER)
    .useValue(logger)
    .overrideProvider(HEALTH_INDICATORS)
    .useValue([new StubHealthIndicator("database", database), new StubHealthIndicator("engine", engine)])
    .overrideProvider(SCHEDULER_ENGINE)
    .useValue(schedulerEngine)
    .overrideProvider(ResyncScheduler)
    .useValue(new FakeResync())
    .overrideProvider(RecoverStalledRuns)
    .useValue(new FakeRecovery())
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
      .overrideProvider(SCHEDULER_ENGINE)
      .useValue(new RecordingEngine())
      .overrideProvider(ResyncScheduler)
      .useValue(new FakeResync())
      .overrideProvider(RecoverStalledRuns)
      .useValue(new FakeRecovery())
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

  // 003 T059 — the engine consumes with ExecuteRun once the worker is ready, and stops first.
  it("starts the engine with ExecuteRun after app.ready, and stops it before the heartbeat on shutdown", async () => {
    const journal: string[] = [];
    const engine = new RecordingEngine(journal);
    const { app, logger } = await workerWith("up", "up", engine);
    const deps: WorkerDeps = {
      processLike: new EventEmitter(),
      exit: () => undefined,
      heartbeatWriter: {
        write: () => Promise.resolve(),
        remove: () => {
          journal.push("heartbeat.stop");
          return Promise.resolve();
        },
      },
    };

    const handle = await startWorker(app, config, { version: "1.2.3" }, deps);

    const events = logger.entries.map((entry) => entry.event);
    expect(events.indexOf("engine.started")).toBeGreaterThan(events.indexOf("app.ready"));
    expect(logger.byEvent("engine.started")[0]?.fields).toMatchObject({ engine: "db", concurrency: 5 });
    expect(engine.handler).toBe(app.get(ExecuteRun).execute);

    await handle.shutdown("SIGTERM");
    expect(journal).toEqual(["engine.start", `engine.stop(${config.shutdownGraceMs})`, "heartbeat.stop"]);
  });

  // 003 T083 — a background startup resync once the engine consumes, then periodic resync and
  // stalled recovery every RESYNC_INTERVAL_MS, each pass in its own correlation scope.
  it("runs a startup resync after engine.started, then resync and recovery every interval", async () => {
    const journal: string[] = [];
    const clock = new FakeClock("2026-12-04T10:00:00.000Z");
    const context = new AlsCorrelationContext();
    const resync = new FakeResync(journal, context);
    const recovery = new FakeRecovery(journal);
    const logger = new InMemoryLogger();
    const app = await Test.createTestingModule({ imports: [WorkerModule.forRoot(config)] })
      .overrideProvider(LOGGER)
      .useValue(logger)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .overrideProvider(CORRELATION_CONTEXT)
      .useValue(context)
      .overrideProvider(HEALTH_INDICATORS)
      .useValue([new StubHealthIndicator("database", "up"), new StubHealthIndicator("engine", "up")])
      .overrideProvider(SCHEDULER_ENGINE)
      .useValue(new RecordingEngine(journal))
      .overrideProvider(ResyncScheduler)
      .useValue(resync)
      .overrideProvider(RecoverStalledRuns)
      .useValue(recovery)
      .compile();

    const handle = await startWorker(app, config, { version: "1.2.3" }, testDeps());
    await clock.advance(0);

    expect(journal).toEqual(["engine.start", "resync(startup)"]);
    await clock.advance(config.resyncIntervalMs - 1);
    expect(journal).toHaveLength(2);
    await clock.advance(1);
    expect(journal.slice(2).sort()).toEqual(["recovery", "resync(periodic)"]);
    await clock.advance(config.resyncIntervalMs);
    expect(resync.passes.map((pass) => pass.trigger)).toEqual(["startup", "periodic", "periodic"]);
    expect(recovery.passes).toBe(2);

    const scopes = resync.passes.map((pass) => pass.correlationId);
    expect(scopes.every((id) => typeof id === "string" && id !== "")).toBe(true);
    expect(new Set(scopes).size).toBe(scopes.length);

    await handle.shutdown("SIGTERM");
    await clock.advance(config.resyncIntervalMs * 3);
    expect(resync.passes).toHaveLength(3);
    expect(recovery.passes).toBe(2);
  });
});

// 003 T094 — shutdown order and limits (research R13, FR-030, SC-010).
describe("startWorker shutdown (US6)", { timeout: 20_000 }, () => {
  const GRACE = config.shutdownGraceMs;

  /** An engine whose `stop` drains for `drainFor(drainMs)` ms on the fake clock, or never. */
  class DrainingEngine extends RecordingEngine {
    constructor(
      journal: string[],
      private readonly clock: FakeClock,
      private readonly drainFor: (drainMs: number) => number | "never",
    ) {
      super(journal);
    }

    override async stop(options: { readonly drainMs: number }): Promise<void> {
      await super.stop(options);
      const ms = this.drainFor(options.drainMs);
      if (ms === "never") return new Promise<void>(() => {});
      await this.clock.delay(ms);
    }
  }

  /** A resync whose periodic pass can be held open by the test. */
  class HeldResync extends FakeResync {
    hold: Promise<void> | undefined;

    override async execute(trigger: ResyncTrigger) {
      const result = await super.execute(trigger);
      if (trigger === "periodic" && this.hold) await this.hold;
      return result;
    }
  }

  async function shutdownHarness(options: {
    drainFor?: (drainMs: number) => number | "never";
    removeHeartbeat?: () => Promise<void>;
  }) {
    const journal: string[] = [];
    const exits: number[] = [];
    const clock = new FakeClock("2026-12-04T10:00:00.000Z");
    const resync = new HeldResync(journal);
    const logger = new InMemoryLogger();
    const app = await Test.createTestingModule({ imports: [WorkerModule.forRoot(config)] })
      .overrideProvider(LOGGER)
      .useValue(logger)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .overrideProvider(HEALTH_INDICATORS)
      .useValue([new StubHealthIndicator("database", "up"), new StubHealthIndicator("engine", "up")])
      .overrideProvider(SCHEDULER_ENGINE)
      .useValue(new DrainingEngine(journal, clock, options.drainFor ?? (() => 0)))
      .overrideProvider(ResyncScheduler)
      .useValue(resync)
      .overrideProvider(RecoverStalledRuns)
      .useValue(new FakeRecovery(journal))
      .compile();
    const closeApp = app.close.bind(app);
    app.close = async () => {
      journal.push("app.close");
      await closeApp();
    };
    const handle = await startWorker(
      app,
      config,
      { version: "1.2.3" },
      {
        processLike: new EventEmitter(),
        exit: (code) => void exits.push(code),
        heartbeatWriter: {
          write: () => Promise.resolve(),
          remove: async () => {
            journal.push("heartbeat.stop");
            await options.removeHeartbeat?.();
          },
        },
      },
    );
    await clock.advance(0);
    journal.splice(0); // keep only what the shutdown does
    return { journal, exits, clock, resync, logger, handle };
  }

  it("an idle worker stops the engine, the periodic jobs, the heartbeat, then the app, and exits 0 at once", async () => {
    const { journal, exits, handle, logger } = await shutdownHarness({});

    await handle.shutdown("SIGTERM");

    expect(journal).toEqual([`engine.stop(${GRACE})`, "heartbeat.stop", "app.close"]);
    expect(exits).toEqual([0]);
    expect(logger.byEvent("app.shutdown_completed")[0]?.fields).toMatchObject({
      durationMs: 0,
      forced: false,
    });
  });

  it("waits for a running periodic pass after the engine stops, before the heartbeat", async () => {
    const { journal, exits, clock, resync, handle } = await shutdownHarness({});
    let release!: () => void;
    resync.hold = new Promise<void>((resolve) => (release = resolve));
    await clock.advance(config.resyncIntervalMs); // a periodic resync pass starts and is held
    journal.splice(0);

    const stopping = handle.shutdown("SIGTERM");
    await clock.advance(0);
    expect(journal).toEqual([`engine.stop(${GRACE})`]);

    release();
    await stopping;
    expect(journal).toEqual([`engine.stop(${GRACE})`, "heartbeat.stop", "app.close"]);
    expect(exits).toEqual([0]);
  });

  it("exits 0 when the drain hits its limit (SHUTDOWN_GRACE_MS)", async () => {
    const { exits, clock, handle, logger } = await shutdownHarness({ drainFor: (drainMs) => drainMs });

    const stopping = handle.shutdown("SIGTERM");
    await clock.advance(0); // the engine's drain timer starts
    await clock.advance(GRACE);
    await stopping;

    expect(exits).toEqual([0]);
    expect(logger.byEvent("app.shutdown_completed")[0]?.fields).toMatchObject({
      durationMs: GRACE,
      forced: false,
    });
  });

  it("forces exit 1 at SHUTDOWN_GRACE_MS + 5 s when a later step hangs", async () => {
    const { exits, clock, handle, logger } = await shutdownHarness({
      removeHeartbeat: () => new Promise<void>(() => {}),
    });

    const stopping = handle.shutdown("SIGTERM");
    await clock.advance(GRACE + 4999);
    expect(exits).toEqual([]);
    await clock.advance(1);
    await stopping;

    expect(exits).toEqual([1]);
    expect(logger.byEvent("app.shutdown_completed")[0]?.fields).toMatchObject({ forced: true });
  });
});
