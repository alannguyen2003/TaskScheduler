// e2e support for the worker (003 T041): real PostgreSQL (migrated) and Redis on Testcontainers,
// and an in-process worker built from the real WorkerModule. The engine is a parameter, the
// executor registry can be overridden, and schedules are created through the real
// `CreateSchedule` use case with the worker's engine as producer, as the api would.
// 004 T022 (research R16): `realExecutors` runs the production registry against per-harness temp
// file areas; `overrides`, `insertScheduleRow` and `logs()` support the task handler e2e tests.
import "reflect-metadata";
import { execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { INestApplicationContext } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import {
  CLOCK,
  CORRELATION_CONTEXT,
  CreateSchedule,
  handOff,
  LOGGER,
  MapTaskExecutorRegistry,
  SCHEDULER_ENGINE,
  StubTaskExecutor,
  TASK_EXECUTORS,
  type Clock,
  type CorrelationContext,
  type EngineName,
  type FileArea,
  type LogFields,
  type Logger,
  type ScheduleDraft,
  type SchedulerEngine,
  type SchedulerPort,
  type TaskExecutorRegistry,
} from "@sta/application";
import { InMemoryLogger } from "@sta/application/testing";
import {
  ExecutionSettings,
  Schedule,
  TASK_TYPES,
  Timing,
  type JsonObject,
  type TaskPayload,
  type TaskType,
} from "@sta/domain";
import {
  AlsCorrelationContext,
  BullMqScheduler,
  createPrismaClient,
  createRedisClient,
  CronParserCalculator,
  DbPollingScheduler,
  PinoLogger,
  PrismaScheduleQueries,
  PrismaScheduleRepository,
  Sha256Hasher,
  SystemClock,
  UuidV7IdGenerator,
  type PrismaClient,
  type WorkerConfig,
} from "@sta/infrastructure";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { startMailpit, type Mailpit } from "../../../../packages/infrastructure/src/mail/test-support.js";
import { startWorker, type WorkerDeps } from "../../src/bootstrap.js";
import { WorkerModule } from "../../src/worker.module.js";

const run = promisify(execFile);
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const isWindows = process.platform === "win32";

export const ENGINES: readonly EngineName[] = ["bullmq", "db"];

// 004 T048: Mailpit for the email tests (a Testcontainers container; see mail/test-support.ts).
export { startMailpit, type Mailpit };

/** A TCP port that is free right now, so a container keeps its host port across stop/start. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port")),
      );
    });
  });
}

// ---- infrastructure ---------------------------------------------------------------------------------

export interface WorkerInfra {
  readonly databaseUrl: string;
  readonly redisUrl: string;
  /** For seeding and assertions only; each worker has its own client. */
  readonly prisma: PrismaClient;
  readonly postgres: StartedPostgreSqlContainer;
  readonly redis: StartedRedisContainer;
  /** Empties every schedule table, the DB engine's table, and Redis. */
  readonly reset: () => Promise<void>;
  readonly stop: () => Promise<void>;
}

export async function startWorkerInfra(): Promise<WorkerInfra> {
  const [pgPort, redisPort] = await Promise.all([freePort(), freePort()]);
  const [postgres, redis] = await Promise.all([
    new PostgreSqlContainer("postgres:17-alpine").withExposedPorts({ container: 5432, host: pgPort }).start(),
    new RedisContainer("redis:7-alpine").withExposedPorts({ container: 6379, host: redisPort }).start(),
  ]);
  const databaseUrl = postgres.getConnectionUri();
  const redisUrl = redis.getConnectionUrl();
  await run(
    isWindows ? "pnpm.cmd" : "pnpm",
    ["--filter", "@sta/infrastructure", "run", "--silent", "db:migrate"],
    { cwd: repoRoot, env: { ...process.env, DATABASE_URL: databaseUrl }, shell: isWindows },
  );
  const prisma = createPrismaClient({ databaseUrl, connectionTimeoutMs: 5000 });
  return {
    databaseUrl,
    redisUrl,
    prisma,
    postgres,
    redis,
    reset: async () => {
      await prisma.$executeRawUnsafe(
        "TRUNCATE imported_records, uploaded_files, scheduler_jobs, run_attempts, task_runs, schedules",
      );
      const client = createRedisClient({ redisUrl, connectTimeoutMs: 2000 });
      try {
        await client.connect();
        await client.flushall();
      } finally {
        client.disconnect();
      }
    },
    stop: async () => {
      await prisma.$disconnect();
      await Promise.all([postgres.stop(), redis.stop()]);
    },
  };
}

// ---- schedules ---------------------------------------------------------------------------------------

type Creator = (input: CreateOptions) => Promise<{ scheduleId: string; runId: string }>;

/** `POST /api/schedules` as the api runs it, with `scheduler` as the producer. */
function scheduleCreator(
  infra: WorkerInfra,
  scheduler: SchedulerPort,
  engine: EngineName,
  logger: Logger,
): Creator {
  const createSchedule = new CreateSchedule(
    {
      repository: new PrismaScheduleRepository(infra.prisma),
      queries: new PrismaScheduleQueries(infra.prisma),
      scheduler,
      cron: new CronParserCalculator(),
      hasher: new Sha256Hasher(),
      clock: new SystemClock(),
      ids: new UuidV7IdGenerator(),
      logger,
      correlation: new AlsCorrelationContext(),
    },
    {
      defaults: {
        timezone: "UTC",
        maxAttempts: 3,
        timeoutMsByType: { FILE_READ: 10_000, FILE_IMPORT: 10_000, FORM_FILL: 10_000, EMAIL: 10_000 },
        maxImportFiles: 20,
      },
      engine,
    },
  );
  return async (input) => {
    const draft: ScheduleDraft = {
      type: input.type,
      payload: input.payload,
      timing: input.cronExpr ? { cronExpr: input.cronExpr } : { scheduleAt: input.scheduleAt ?? new Date() },
      maxAttempts: input.maxAttempts,
      timeoutMs: input.timeoutMs,
    };
    const result = await createSchedule.execute({ rawRequest: {}, parseDraft: () => draft });
    const scheduleId = result.schedule.id;
    const first = await infra.prisma.taskRun.findFirstOrThrow({
      where: { scheduleId },
      orderBy: { scheduledAt: "asc" },
    });
    return { scheduleId, runId: first.id };
  };
}

/** A producer that is always down: the api's hand-off is lost and only resync can deliver. */
const unreachableScheduler: SchedulerPort = {
  scheduleRun: () => Promise.reject(new Error("scheduler unreachable")),
  unscheduleRun: () => Promise.reject(new Error("scheduler unreachable")),
};

/** Creates a schedule while no worker runs and the hand-off fails (the run stays in PostgreSQL). */
export function createWithLostHandOff(
  infra: WorkerInfra,
  input: CreateOptions,
): Promise<{ scheduleId: string; runId: string }> {
  return scheduleCreator(infra, unreachableScheduler, "db", new InMemoryLogger())(input);
}

// ---- worker -----------------------------------------------------------------------------------------

/**
 * The real clock until `freeze()`; after it, no delay ever fires again (pending ones included),
 * as in a process that died. An in-process "crash" would otherwise leave the dead worker's
 * timers running, e.g. the attempt timeout that records `timeout` behind the recovery's back.
 */
class FreezableClock implements Clock {
  readonly #system = new SystemClock();
  #frozen = false;

  now(): Date {
    return this.#system.now();
  }

  delay(ms: number, signal?: AbortSignal): Promise<void> {
    return this.#system
      .delay(ms, signal)
      .then(() => (this.#frozen ? new Promise<void>(() => {}) : undefined));
  }

  freeze(): void {
    this.#frozen = true;
  }
}

export interface HarnessOptions {
  readonly engine: EngineName;
  /** Replaces the stub executors (e.g. a `ScriptedExecutor`'s registry). */
  readonly executors?: TaskExecutorRegistry;
  /**
   * 004: run the production executor registry (the module's own `TASK_EXECUTORS`) instead of the
   * stubs, against temp `files/` and `uploads/` areas of this harness (or `areas`, to share them
   * with an earlier worker). Ignored when `executors` is given.
   */
  readonly realExecutors?: boolean;
  /** Existing areas to use with `realExecutors`, e.g. a crashed worker's. */
  readonly areas?: FileAreas;
  /** The SMTP server for `realExecutors` (`startMailpit()`); without it, a port nothing listens on. */
  readonly mailpit?: Mailpit;
  /** Further providers to replace, e.g. `FILE_STORE` with a `BlockOnceFileStore` (004 T083). */
  readonly overrides?: readonly { readonly token: symbol; readonly value: unknown }[];
  readonly config?: Partial<WorkerConfig>;
}

/** The two file areas of a harness worker (`FILES_BASE_DIR`, `UPLOADS_DIR`). */
export interface FileAreas {
  readonly files: string;
  readonly uploads: string;
}

/** A schedule written straight to the database, skipping every payload check (004 T044). */
export interface InsertScheduleOptions {
  readonly type: TaskType;
  readonly payload: JsonObject;
  readonly scheduleAt?: Date;
  readonly timeoutMs?: number;
  readonly maxAttempts?: number;
}

export interface CreateOptions {
  readonly type: TaskType;
  readonly payload: unknown;
  readonly scheduleAt?: Date;
  readonly cronExpr?: string;
  readonly maxAttempts?: number;
  readonly timeoutMs?: number;
}

/** The run columns the e2e tests read. */
export interface RunRow {
  readonly id: string;
  readonly scheduleId: string;
  readonly status: string;
  readonly scheduledAt: Date;
  readonly nextAttemptAt: Date | null;
  readonly attemptCount: number;
  readonly result: unknown;
  readonly lastError: unknown;
  readonly cancelReason: string | null;
}

/** The attempt columns the e2e tests read. */
export interface AttemptRow {
  readonly attemptNo: number;
  readonly correlationId: string;
  readonly dueAt: Date;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly lagMs: number | null;
  readonly outcome: string;
  readonly errorCode: string | null;
}

export interface HarnessWorker {
  readonly app: INestApplicationContext;
  readonly config: WorkerConfig;
  readonly logger: InMemoryLogger;
  readonly engine: SchedulerEngine;
  /** The exit codes the worker asked for (its shutdown calls `exit` once). */
  readonly exitCodes: readonly number[];
  /** Creates a schedule as `POST /api/schedules` would; returns its id and its first run's id. */
  create(input: CreateOptions): Promise<{ scheduleId: string; runId: string }>;
  /**
   * Writes a schedule and its first run through `PrismaScheduleRepository`, bypassing contracts
   * and domain payload validation (a stored payload that no longer fits), then hands the run off.
   */
  insertScheduleRow(input: InsertScheduleOptions): Promise<{ scheduleId: string; runId: string }>;
  /** The file areas, with `realExecutors`; `undefined` otherwise. */
  readonly areas: FileAreas | undefined;
  /** Writes a file into an area (with `realExecutors`), creating parent directories. */
  writeFile(area: FileArea, relativePath: string, content: string | Uint8Array): Promise<void>;
  /** Every record the worker logged so far, as pino serialised it (JSON objects, in order). */
  logs(): Record<string, unknown>[];
  /** Polls the database until the run is in one of `statuses`; returns that row. */
  waitForRunStatus(runId: string, statuses: string | readonly string[], timeoutMs?: number): Promise<RunRow>;
  attempts(runId: string): Promise<AttemptRow[]>;
  /**
   * Waits until the engine no longer holds the delivery of `runId`/`attempt` (a BullMQ job or a
   * `scheduler_jobs` row). The run's status is written before the handler resolves, so a run can
   * be `success` while its delivery is still being completed.
   */
  waitForDeliveryReleased(runId: string, attempt: number, timeoutMs?: number): Promise<void>;
  scheduleStatus(scheduleId: string): Promise<string>;
  /** The graceful shutdown a SIGTERM triggers; afterwards nothing of it runs on (the process exited). */
  stop(): Promise<void>;
  /** Drops the worker without draining or releasing what its engine holds (a crash). */
  crash(): Promise<void>;
}

/** Fast settings for tests; each stays within the bounds of contracts/configuration.md. */
export function testWorkerConfig(infra: WorkerInfra, overrides: Partial<WorkerConfig> = {}): WorkerConfig {
  return Object.freeze({
    nodeEnv: "test",
    logLevel: "debug",
    logPretty: false,
    databaseUrl: infra.databaseUrl,
    schedulerEngine: "bullmq",
    redisUrl: infra.redisUrl,
    readinessCheckTimeoutMs: 2000,
    shutdownGraceMs: 5000,
    heartbeatFile: "/tmp/sta-worker-e2e.heartbeat",
    workerConcurrency: 5,
    retryBaseDelayMs: 100,
    retryMaxDelayMs: 1000,
    stallGraceMs: 1000,
    resyncIntervalMs: 60_000,
    misfirePolicy: "fire_once",
    misfireThresholdMs: 60_000,
    dbPollIntervalMs: 100,
    dbLeaseMs: 60_000,
    // 004: unused by the stub registry; `realExecutors` points them at per-harness temp areas.
    filesBaseDir: "/data/files",
    uploadsDir: "/data/uploads",
    maxUploadMb: 10,
    smtpHost: "localhost",
    smtpPort: 1025,
    smtpFrom: "scheduler@local.test",
    ...overrides,
  } satisfies WorkerConfig);
}

/** Per-process scratch root for harness file areas, removed when the test process exits. */
let scratchRoot: string | undefined;
function newFileAreas(): FileAreas {
  if (scratchRoot === undefined) {
    const root = mkdtempSync(join(tmpdir(), "sta-worker-e2e-"));
    scratchRoot = root;
    process.once("exit", () => rmSync(root, { recursive: true, force: true }));
  }
  const root = mkdtempSync(join(scratchRoot, "areas-"));
  const areas = { files: join(root, "files"), uploads: join(root, "uploads") };
  mkdirSync(areas.files);
  mkdirSync(areas.uploads);
  return areas;
}

/** Sends every entry to both loggers: the 003 tests read the first, `logs()` the second. */
class TeeLogger implements Logger {
  constructor(
    private readonly first: Logger,
    private readonly second: Logger,
  ) {}

  debug(event: string, fields?: LogFields, msg?: string): void {
    this.first.debug(event, fields, msg);
    this.second.debug(event, fields, msg);
  }

  info(event: string, fields?: LogFields, msg?: string): void {
    this.first.info(event, fields, msg);
    this.second.info(event, fields, msg);
  }

  warn(event: string, fields?: LogFields, msg?: string): void {
    this.first.warn(event, fields, msg);
    this.second.warn(event, fields, msg);
  }

  error(event: string, fields?: LogFields, msg?: string): void {
    this.first.error(event, fields, msg);
    this.second.error(event, fields, msg);
  }

  fatal(event: string, fields?: LogFields, msg?: string): void {
    this.first.fatal(event, fields, msg);
    this.second.fatal(event, fields, msg);
  }

  child(bindings: LogFields): Logger {
    return new TeeLogger(this.first.child(bindings), this.second.child(bindings));
  }
}

export async function startHarnessWorker(
  infra: WorkerInfra,
  options: HarnessOptions,
): Promise<HarnessWorker> {
  const realExecutors = options.realExecutors === true && options.executors === undefined;
  const areas = realExecutors ? (options.areas ?? newFileAreas()) : undefined;
  const fileConfig: Partial<WorkerConfig> = areas
    ? {
        filesBaseDir: areas.files,
        uploadsDir: areas.uploads,
        maxUploadMb: 10,
        smtpHost: options.mailpit?.host ?? "localhost",
        smtpPort: options.mailpit?.smtpPort ?? (await freePort()),
      }
    : {};
  const config = testWorkerConfig(infra, {
    schedulerEngine: options.engine,
    ...fileConfig,
    ...options.config,
  });
  const logger = new InMemoryLogger();
  const records: string[] = [];
  const workerClock = new FreezableClock();
  let builder = Test.createTestingModule({ imports: [WorkerModule.forRoot(config)] })
    .overrideProvider(LOGGER)
    .useFactory({
      inject: [CORRELATION_CONTEXT],
      factory: (context: CorrelationContext) =>
        new TeeLogger(
          logger,
          new PinoLogger({
            service: "worker",
            level: "debug",
            getCorrelationId: () => context.currentId(),
            destination: { write: (line: string) => void records.push(line) },
          }),
        ),
    })
    .overrideProvider(CLOCK)
    .useValue(workerClock);
  // The 003 tests run on the stubs: production executors would do real work (004 research R16).
  const executors =
    options.executors ??
    (realExecutors
      ? undefined
      : new MapTaskExecutorRegistry(TASK_TYPES.map((type) => new StubTaskExecutor(type))));
  if (executors) builder = builder.overrideProvider(TASK_EXECUTORS).useValue(executors);
  for (const { token, value } of options.overrides ?? [])
    builder = builder.overrideProvider(token).useValue(value);
  const app: INestApplicationContext = await builder.compile();

  const processLike = new EventEmitter();
  const exitCodes: number[] = [];
  const deps: WorkerDeps = {
    processLike,
    exit: (code) => void exitCodes.push(code),
    heartbeatWriter: { write: () => Promise.resolve(), remove: () => Promise.resolve() },
  };
  const handle = await startWorker(app, config, { version: "e2e" }, deps);
  const engine = app.get<SchedulerEngine>(SCHEDULER_ENGINE);

  const create = scheduleCreator(infra, engine, options.engine, logger);
  const repository = new PrismaScheduleRepository(infra.prisma);
  const ids = new UuidV7IdGenerator();

  let closed = false;

  return {
    app,
    config,
    logger,
    engine,
    exitCodes,
    create,
    areas,

    async insertScheduleRow(input: InsertScheduleOptions) {
      const scheduleAt = input.scheduleAt ?? new Date();
      const now = new Date(Math.min(Date.now(), scheduleAt.getTime() - 1));
      // Deliberately not `TaskPayload.of`: the point is a payload the checks would refuse.
      const payload: TaskPayload = Object.freeze({ type: input.type, value: input.payload });
      const correlationId = "e2e-inserted-row";
      const { schedule, change } = Schedule.create({
        id: ids.next(),
        runId: ids.next(),
        payload,
        timing: Timing.once(scheduleAt),
        settings: ExecutionSettings.of(input.maxAttempts ?? 3, input.timeoutMs ?? 10_000),
        idempotency: null,
        source: null,
        originCorrelationId: correlationId,
        firstDueAt: scheduleAt,
        now,
      });
      const [run] = change.newRuns;
      if (!run) throw new Error("Schedule.create produced no run");
      await repository.insert(schedule, run);
      await handOff(change.toHandOff, {
        deps: { scheduler: engine, logger },
        options: { engine: options.engine },
        scheduleId: schedule.id,
        correlationId,
      });
      return { scheduleId: schedule.id, runId: run.id };
    },

    async writeFile(area: FileArea, relativePath: string, content: string | Uint8Array): Promise<void> {
      if (!areas) throw new Error("writeFile needs a harness started with realExecutors: true");
      const path = join(areas[area], relativePath);
      mkdirSync(dirname(path), { recursive: true });
      await writeFile(path, content);
    },

    logs(): Record<string, unknown>[] {
      return records
        .flatMap((chunk) => chunk.split("\n"))
        .filter((line) => line.startsWith("{"))
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    },

    async waitForRunStatus(runId: string, statuses: string | readonly string[], timeoutMs = 15_000) {
      const wanted = typeof statuses === "string" ? [statuses] : statuses;
      const deadline = Date.now() + timeoutMs;
      let last: RunRow | null = null;
      while (Date.now() < deadline) {
        last = await infra.prisma.taskRun.findUnique({ where: { id: runId } });
        if (last && wanted.includes(last.status)) return last;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(
        `run ${runId} did not reach ${wanted.join("|")}; last status ${last?.status ?? "none"}`,
      );
    },

    async waitForDeliveryReleased(runId: string, attempt: number, timeoutMs = 10_000): Promise<void> {
      const held = async (): Promise<boolean> => {
        if (options.engine === "db") {
          return (await infra.prisma.schedulerJob.count({ where: { runId, attemptNo: attempt } })) > 0;
        }
        const redis = createRedisClient({ redisUrl: infra.redisUrl, connectTimeoutMs: 2000 });
        try {
          await redis.connect();
          return (await redis.exists(`bull:task-runs:${runId}-a${attempt}`)) > 0;
        } finally {
          redis.disconnect();
        }
      };
      const deadline = Date.now() + timeoutMs;
      while (await held()) {
        if (Date.now() > deadline) throw new Error(`delivery ${runId}-a${attempt} still held`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },

    attempts(runId: string): Promise<AttemptRow[]> {
      return infra.prisma.runAttempt.findMany({ where: { runId }, orderBy: { attemptNo: "asc" } });
    },

    async scheduleStatus(scheduleId: string): Promise<string> {
      return (await infra.prisma.schedule.findUniqueOrThrow({ where: { id: scheduleId } })).status;
    },

    async stop(): Promise<void> {
      if (closed) return;
      closed = true;
      await handle.shutdown("SIGTERM");
      workerClock.freeze(); // the process has exited: a cut-off attempt's timers never fire
    },

    async crash(): Promise<void> {
      if (closed) return;
      closed = true;
      workerClock.freeze();
      if (engine instanceof BullMqScheduler) await engine.abandon();
      if (engine instanceof DbPollingScheduler) engine.abandon();
      await app.close();
    },
  };
}
