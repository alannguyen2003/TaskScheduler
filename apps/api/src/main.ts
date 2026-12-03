// Composition root entry point. The only api module (with check-config.ts) that reads process.env.
import "reflect-metadata";
import { readFileSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { CLOCK, LOGGER, type Clock, type Logger } from "@sta/application";
import { apiSchema, loadConfig } from "@sta/infrastructure";
import { AppModule } from "./app.module.js";
import { NestLoggerAdapter } from "./composition/nest-logger.adapter.js";
import { configureHttpApp } from "./http/configure-http-app.js";
import { installApiShutdown } from "./lifecycle/install-api-shutdown.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};

const config = loadConfig(apiSchema, process.env);

const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
  bodyParser: false,
  bufferLogs: true,
});
app.useLogger(app.get(NestLoggerAdapter));
configureHttpApp(app, config);

const logger = app.get<Logger>(LOGGER);
logger.info("app.starting", { engine: config.schedulerEngine, nodeEnv: config.nodeEnv, version });

try {
  await app.listen(config.port);
} catch (err) {
  logger.fatal("app.listen_failed", { err, port: config.port });
  process.exit(1);
}
logger.info("app.ready", { port: config.port });

installApiShutdown(app, {
  logger,
  clock: app.get<Clock>(CLOCK),
  graceMs: config.shutdownGraceMs,
  exit: (code) => process.exit(code),
  processLike: process,
});
