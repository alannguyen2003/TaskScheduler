import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { CLOCK, LOGGER, type Clock, type Logger } from "@sta/application";
import { connectionTargets, installProcessHandlers, type ApiConfig } from "@sta/infrastructure";
import { AppModule } from "./app.module.js";
import { NestLoggerAdapter } from "./composition/nest-logger.adapter.js";
import { configureHttpApp } from "./http/configure-http-app.js";
import { installApiShutdown } from "./lifecycle/install-api-shutdown.js";

/**
 * Creates and starts the api from an already validated configuration: HTTP pipeline, listen,
 * graceful shutdown on SIGTERM/SIGINT (FR-031) and the process safety net (research R7).
 * Loaded by main.ts only after validation, so a bad configuration never even loads Nest.
 */
export async function startApi(config: ApiConfig, version: string): Promise<void> {
  // Multer writes request files here before UploadFiles moves them into place (004 research R12).
  // UPLOADS_DIR was checked writable at startup, so creating the staging directory cannot fail.
  mkdirSync(join(config.uploadsDir, ".incoming"), { recursive: true });
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    bodyParser: false,
    bufferLogs: true,
  });
  app.useLogger(app.get(NestLoggerAdapter));
  configureHttpApp(app, config);

  const logger = app.get<Logger>(LOGGER);
  logger.info("app.starting", {
    engine: config.schedulerEngine,
    nodeEnv: config.nodeEnv,
    version,
    ...connectionTargets(config),
  });

  try {
    await app.listen(config.port);
  } catch (err) {
    logger.fatal("app.listen_failed", { err, port: config.port });
    process.exit(1);
  }
  logger.info("app.ready", { port: config.port });

  const { shutdown } = installApiShutdown(app, {
    logger,
    clock: app.get<Clock>(CLOCK),
    graceMs: config.shutdownGraceMs,
    exit: (code) => process.exit(code),
    processLike: process,
  });
  // Anything that escapes every handler: fatal log, graceful shutdown, exit 1 (research R7).
  installProcessHandlers({ processLike: process, logger, shutdown });
}
