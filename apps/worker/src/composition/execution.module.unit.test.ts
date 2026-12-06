// 004 T087 — FR-001: in production every task type runs its real executor; no stub is left.
import "reflect-metadata";
import { Global, Module } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import {
  CLOCK,
  CORRELATION_CONTEXT,
  CRON_CALCULATOR,
  EmailExecutor,
  FILE_STORE,
  FileImportExecutor,
  FileReadExecutor,
  FormFillExecutor,
  ID_GENERATOR,
  IMPORT_PARSER,
  IMPORTED_RECORD_REPOSITORY,
  LOGGER,
  MAILER,
  RANDOM,
  SCHEDULER,
  StubTaskExecutor,
  TASK_EXECUTORS,
  UPLOADED_FILE_REPOSITORY,
  type TaskExecutorRegistry,
} from "@sta/application";
import { TASK_TYPES } from "@sta/domain";
import type { WorkerConfig } from "@sta/infrastructure";
import { describe, expect, it } from "vitest";
import { ExecutionModule } from "./execution.module.js";
import { PRISMA_CLIENT } from "./persistence.module.js";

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

/**
 * Every port the module injects, as an empty stand-in: building the registry only stores them, so
 * nothing is called and nothing connects.
 */
const PORTS = [
  PRISMA_CLIENT,
  SCHEDULER,
  CRON_CALCULATOR,
  CLOCK,
  ID_GENERATOR,
  RANDOM,
  LOGGER,
  CORRELATION_CONTEXT,
  FILE_STORE,
  MAILER,
  UPLOADED_FILE_REPOSITORY,
  IMPORTED_RECORD_REPOSITORY,
  IMPORT_PARSER,
];

@Global()
@Module({ providers: PORTS.map((token) => ({ provide: token, useValue: {} })), exports: PORTS })
class StubPortsModule {}

const EXPECTED = {
  FILE_READ: FileReadExecutor,
  FILE_IMPORT: FileImportExecutor,
  FORM_FILL: FormFillExecutor,
  EMAIL: EmailExecutor,
} as const;

describe("ExecutionModule TASK_EXECUTORS (FR-001)", () => {
  it("maps each task type to its real executor and none to a stub", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [StubPortsModule, ExecutionModule.forRoot(config)],
    }).compile();
    const registry = moduleRef.get<TaskExecutorRegistry>(TASK_EXECUTORS);

    expect([...TASK_TYPES].sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const type of TASK_TYPES) {
      const executor = registry.get(type);
      expect(executor, type).toBeInstanceOf(EXPECTED[type]);
      expect(executor, type).not.toBeInstanceOf(StubTaskExecutor);
      expect(executor.type).toBe(type);
    }
    await moduleRef.close();
  });
});
