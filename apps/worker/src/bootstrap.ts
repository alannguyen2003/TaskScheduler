import type { INestApplicationContext } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  CheckReadiness,
  CLOCK,
  CORRELATION_CONTEXT,
  ID_GENERATOR,
  LOGGER,
  type Clock,
  type CorrelationContext,
  type IdGenerator,
  type Logger,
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
import { WorkerModule } from "./worker.module.js";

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
 * the liveness heartbeat (research R10) and graceful shutdown on SIGTERM/SIGINT (FR-031).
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
  const heartbeat = new Heartbeat(config.heartbeatFile, clock, deps.heartbeatWriter);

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
  });

  const gracefulShutdown = createGracefulShutdown({
    logger,
    clock,
    graceMs: config.shutdownGraceMs,
    exit: deps.exit,
    close: async () => {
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
