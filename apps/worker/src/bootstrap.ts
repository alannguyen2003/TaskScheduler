import type { INestApplicationContext } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  CheckReadiness,
  CLOCK,
  CORRELATION_CONTEXT,
  ExecuteRun,
  ID_GENERATOR,
  LOGGER,
  RecoverStalledRuns,
  ResyncScheduler,
  SCHEDULER_ENGINE,
  type Clock,
  type CorrelationContext,
  type IdGenerator,
  type Logger,
  type SchedulerEngine,
} from "@sta/application";
import {
  connectionTargets,
  createGracefulShutdown,
  installProcessHandlers,
  type Shutdown,
  type WorkerConfig,
} from "@sta/infrastructure";
import { NestLoggerAdapter } from "./composition/nest-logger.adapter.js";
import { Heartbeat, type HeartbeatWriter } from "./lifecycle/heartbeat.js";
import { PeriodicJob } from "./lifecycle/periodic-job.js";
import { WorkerModule } from "./worker.module.js";

/** Past the drain limit, how long the remaining shutdown steps may take before exit is forced. */
export const SHUTDOWN_BACKSTOP_MS = 5000;

export interface WorkerInfo {
  readonly version: string;
}

/** Process-level collaborators; `process` in production, fakes in tests. */
export interface WorkerDeps {
  readonly processLike: {
    on(
      event: "SIGTERM" | "SIGINT" | "unhandledRejection" | "uncaughtException",
      listener: (error: unknown) => void,
    ): unknown;
  };
  readonly exit: (code: number) => void;
  readonly heartbeatWriter?: HeartbeatWriter;
}

export interface WorkerHandle {
  /** Runs the graceful shutdown in its own correlation scope. */
  readonly shutdown: Shutdown;
}

const productionDeps: WorkerDeps = { processLike: process, exit: (code) => process.exit(code) };

/** Builds the worker's Nest application context (no HTTP server). */
export async function createWorkerContext(config: WorkerConfig): Promise<INestApplicationContext> {
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(config), { bufferLogs: true });
  app.useLogger(app.get(NestLoggerAdapter));
  return app;
}

/**
 * Starts the worker: lifecycle logs in correlation scopes (FR-025), one readiness probe,
 * the liveness heartbeat (research R10), the engine consuming deliveries with `ExecuteRun`
 * as its handler (003), a background startup resync then periodic resync and stalled-run
 * recovery (003 research R9, R10), and graceful shutdown on SIGTERM/SIGINT (FR-031).
 * Takes the context as a parameter so tests can pass a `TestingModule` with stubbed providers.
 */
export async function startWorker(
  app: INestApplicationContext,
  config: WorkerConfig,
  info: WorkerInfo,
  deps: WorkerDeps = productionDeps,
): Promise<WorkerHandle> {
  const logger = app.get<Logger>(LOGGER);
  const context = app.get<CorrelationContext>(CORRELATION_CONTEXT);
  const ids = app.get<IdGenerator>(ID_GENERATOR);
  const clock = app.get<Clock>(CLOCK);
  const readiness = app.get(CheckReadiness);
  const engine = app.get<SchedulerEngine>(SCHEDULER_ENGINE);
  const executeRun = app.get(ExecuteRun);
  const heartbeat = new Heartbeat(config.heartbeatFile, clock, deps.heartbeatWriter);
  const resync = app.get(ResyncScheduler);
  const recovery = app.get(RecoverStalledRuns);
  const periodic = { clock, logger, correlation: context, ids, intervalMs: config.resyncIntervalMs };
  const jobs = [
    new PeriodicJob({ ...periodic, name: "resync", work: () => resync.execute("periodic") }),
    new PeriodicJob({ ...periodic, name: "stall_recovery", work: () => recovery.execute() }),
  ];

  // One correlation scope for the whole startup: app.starting, the probe and app.ready share an id.
  await context.run(ids.next(), async () => {
    logger.info("app.starting", {
      engine: config.schedulerEngine,
      nodeEnv: config.nodeEnv,
      version: info.version,
      ...connectionTargets(config),
    });
    // Report, never block: the worker starts even if dependencies are still coming up.
    const result = await readiness.execute();
    logger.info("app.ready", { engine: result.engine, dependencies: result.checks });
    await heartbeat.start();
    await engine.start(executeRun.execute);
    logger.info("engine.started", { engine: engine.name, concurrency: config.workerConcurrency });
  });
  // Never awaited here: delivery is not blocked by resync (FR-029). The pass logs its own failure.
  const startupResync = context.run(ids.next(), () => resync.execute("startup"));
  for (const job of jobs) job.start();

  // Research R13: the engine's drain limit decides; the forced exit is only a backstop for a hang
  // in the steps after it, so a drain that runs out its time still exits 0.
  const gracefulShutdown = createGracefulShutdown({
    logger,
    clock,
    graceMs: config.shutdownGraceMs + SHUTDOWN_BACKSTOP_MS,
    exit: deps.exit,
    close: async () => {
      // 1. Stop intake and drain in-flight attempts (logs engine.stopped); cut-off ones stay running.
      await engine.stop({ drainMs: config.shutdownGraceMs });
      // 2. Let a running resync or recovery pass finish, and start no other.
      await Promise.all([startupResync, ...jobs.map((job) => job.stop())]);
      // 3–4. The heartbeat, then the connections.
      await heartbeat.stop();
      await app.close();
    },
  });
  const shutdown: Shutdown = (reason, exitCode) =>
    context.run(ids.next(), () => gracefulShutdown(reason, exitCode));

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    deps.processLike.on(signal, () => void shutdown(signal));
  }
  // Anything that escapes every handler: fatal log, graceful shutdown, exit 1 (research R7).
  installProcessHandlers({ processLike: deps.processLike, logger, shutdown });
  return { shutdown };
}
