// e2e harness: the real AppModule + the real HTTP pipeline, with captured logs (T039).
import "reflect-metadata";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Provider, Type } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { CORRELATION_CONTEXT, LOGGER } from "@sta/application";
import { AlsCorrelationContext, PinoLogger, type ApiConfig } from "@sta/infrastructure";
import request from "supertest";
import { AppModule } from "../../src/app.module.js";
import { configureHttpApp } from "../../src/http/configure-http-app.js";

/** Unreachable dependencies by default: tests that need "up" override the indicators. */
export const testConfig: ApiConfig = Object.freeze({
  nodeEnv: "test",
  logLevel: "debug",
  logPretty: false,
  databaseUrl: "postgresql://test:test@127.0.0.1:1/test",
  schedulerEngine: "db",
  redisUrl: undefined,
  readinessCheckTimeoutMs: 2000,
  shutdownGraceMs: 10_000,
  port: 0,
  httpBodyLimitKb: 1024,
  defaultTimezone: "Asia/Ho_Chi_Minh",
  retryMaxAttempts: 3,
  timeoutFileReadMs: 10_000,
  timeoutFileImportMs: 60_000,
  timeoutFormFillMs: 5000,
  timeoutEmailMs: 15_000,
  maxImportFiles: 20,
  // 004 upload settings. multer creates `<uploadsDir>/.incoming` when the app starts, so the
  // default is a shared temp directory, never a host path; upload tests pass their own.
  uploadsDir: join(tmpdir(), "sta-api-test-uploads"),
  maxUploadMb: 10,
});

export interface Override {
  readonly provide: string | symbol | Type;
  readonly useValue: unknown;
}

export interface TestAppOptions {
  readonly config?: Partial<ApiConfig>;
  readonly overrides?: readonly Override[];
  /** Test-only controllers (e.g. a route that throws), registered only for that test file. */
  readonly controllers?: readonly Type[];
  readonly providers?: readonly Provider[];
}

export type LogRecord = Record<string, unknown>;

export async function createTestApp(options: TestAppOptions = {}) {
  const config: ApiConfig = Object.freeze({ ...testConfig, ...options.config });
  const lines: string[] = [];
  const context = new AlsCorrelationContext();
  const logger = new PinoLogger({
    service: "api",
    level: config.logLevel,
    getCorrelationId: () => context.currentId(),
    destination: { write: (line: string) => void lines.push(line) },
  });

  let builder = Test.createTestingModule({
    imports: [AppModule.forRoot(config)],
    controllers: [...(options.controllers ?? [])],
    providers: [...(options.providers ?? [])],
  })
    .overrideProvider(CORRELATION_CONTEXT)
    .useValue(context)
    .overrideProvider(LOGGER)
    .useValue(logger);
  for (const override of options.overrides ?? []) {
    builder = builder.overrideProvider(override.provide).useValue(override.useValue);
  }

  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
  configureHttpApp(app, config);
  await app.init();

  return {
    app,
    config,
    http: request(app.getHttpServer()),
    logs: (): LogRecord[] => lines.map((line) => JSON.parse(line) as LogRecord),
    close: () => app.close(),
  };
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;
