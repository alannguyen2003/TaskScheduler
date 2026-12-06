import { Module, type DynamicModule } from "@nestjs/common";
import {
  CLOCK,
  CORRELATION_CONTEXT,
  CRON_CALCULATOR,
  EmailExecutor,
  EXECUTION_QUERIES,
  FILE_STORE,
  FileImportExecutor,
  FileReadExecutor,
  FormFillExecutor,
  ExecuteRun,
  ID_GENERATOR,
  IMPORT_PARSER,
  IMPORTED_RECORD_REPOSITORY,
  LOGGER,
  MAILER,
  MapTaskExecutorRegistry,
  RANDOM,
  RecoverStalledRuns,
  ResyncScheduler,
  SCHEDULE_REPOSITORY,
  SCHEDULER,
  StubTaskExecutor,
  TASK_EXECUTORS,
  UPLOADED_FILE_REPOSITORY,
  type Clock,
  type CorrelationContext,
  type CronCalculator,
  type ExecutionDeps,
  type ExecutionQueries,
  type FileStore,
  type IdGenerator,
  type ImportedRecordRepository,
  type ImportParser,
  type Logger,
  type Mailer,
  type Random,
  type ScheduleRepository,
  type SchedulerPort,
  type TaskExecutor,
  type TaskExecutorRegistry,
  type UploadedFileRepository,
} from "@sta/application";
import { TASK_TYPES, type ExecutionPolicy } from "@sta/domain";
import {
  PrismaExecutionQueries,
  PrismaScheduleRepository,
  type PrismaClient,
  type WorkerConfig,
} from "@sta/infrastructure";
import { PRISMA_CLIENT } from "./persistence.module.js";

/** DI token for the worker's one frozen `ExecutionPolicy` (contracts/configuration.md, "Wiring"). */
export const EXECUTION_POLICY = Symbol("EXECUTION_POLICY");
/** DI token for the port bundle the execution use cases share. */
export const EXECUTION_DEPS = Symbol("EXECUTION_DEPS");

export function executionPolicyFrom(config: WorkerConfig): ExecutionPolicy {
  return Object.freeze({
    misfirePolicy: config.misfirePolicy,
    misfireThresholdMs: config.misfireThresholdMs,
    retryBaseDelayMs: config.retryBaseDelayMs,
    retryMaxDelayMs: config.retryMaxDelayMs,
  });
}

/** What the production executors are built from (004); each story adds what its executor needs. */
export interface ExecutorDeps {
  readonly config: WorkerConfig;
  readonly clock: Clock;
  readonly files: FileStore;
  readonly mailer: Mailer;
  readonly uploads: UploadedFileRepository;
  readonly records: ImportedRecordRepository;
  readonly parser: ImportParser;
}

const MB = 1024 * 1024;

/**
 * One executor per task type, in production. 004 started from the four stubs and each story
 * replaced one entry with its real executor; a type without one would still fall back to a stub,
 * and `MapTaskExecutorRegistry` checks every type is covered.
 */
export function productionExecutors(deps: ExecutorDeps): TaskExecutor[] {
  const { files, uploads, parser, records, clock } = deps;
  const real: TaskExecutor[] = [
    new FileReadExecutor(files, clock),
    new FileImportExecutor(
      { files, uploads, parser, records, clock },
      { maxFileBytes: deps.config.maxUploadMb * MB },
    ),
    new FormFillExecutor(clock),
    new EmailExecutor(deps.mailer, clock),
  ];
  const stubs = TASK_TYPES.filter((type) => !real.some((executor) => executor.type === type)).map(
    (type) => new StubTaskExecutor(type),
  );
  return [...real, ...stubs];
}

/** Resync hands off runs due within two intervals (research R10). */
export const resyncLookaheadMs = (config: WorkerConfig): number => 2 * config.resyncIntervalMs;

/**
 * Execution wiring (research R4, R9, R10, R14): the Prisma repository and execution queries, the
 * executor registry built from `productionExecutors` (004 swaps real executors in there, without
 * touching `ExecuteRun`), the execution policy built from config, and the use cases as plain classes.
 */
@Module({})
export class ExecutionModule {
  static forRoot(config: WorkerConfig): DynamicModule {
    return {
      module: ExecutionModule,
      providers: [
        {
          provide: SCHEDULE_REPOSITORY,
          inject: [PRISMA_CLIENT],
          useFactory: (prisma: PrismaClient) => new PrismaScheduleRepository(prisma),
        },
        {
          provide: TASK_EXECUTORS,
          inject: [
            FILE_STORE,
            MAILER,
            CLOCK,
            UPLOADED_FILE_REPOSITORY,
            IMPORTED_RECORD_REPOSITORY,
            IMPORT_PARSER,
          ],
          useFactory: (
            files: FileStore,
            mailer: Mailer,
            clock: Clock,
            uploads: UploadedFileRepository,
            records: ImportedRecordRepository,
            parser: ImportParser,
          ) =>
            new MapTaskExecutorRegistry(
              productionExecutors({ config, clock, files, mailer, uploads, records, parser }),
            ),
        },
        {
          provide: EXECUTION_QUERIES,
          inject: [PRISMA_CLIENT],
          useFactory: (prisma: PrismaClient) => new PrismaExecutionQueries(prisma),
        },
        { provide: EXECUTION_POLICY, useValue: executionPolicyFrom(config) },
        {
          provide: EXECUTION_DEPS,
          inject: [
            SCHEDULE_REPOSITORY,
            SCHEDULER,
            TASK_EXECUTORS,
            CRON_CALCULATOR,
            CLOCK,
            ID_GENERATOR,
            RANDOM,
            LOGGER,
            CORRELATION_CONTEXT,
          ],
          useFactory: (
            repository: ScheduleRepository,
            scheduler: SchedulerPort,
            executors: TaskExecutorRegistry,
            cron: CronCalculator,
            clock: Clock,
            ids: IdGenerator,
            random: Random,
            logger: Logger,
            correlation: CorrelationContext,
          ): ExecutionDeps => ({
            repository,
            scheduler,
            executors,
            cron,
            clock,
            ids,
            random,
            logger,
            correlation,
          }),
        },
        {
          provide: ExecuteRun,
          inject: [EXECUTION_DEPS, EXECUTION_POLICY],
          useFactory: (deps: ExecutionDeps, policy: ExecutionPolicy) =>
            new ExecuteRun(deps, { policy, engine: config.schedulerEngine }),
        },
        {
          provide: RecoverStalledRuns,
          inject: [EXECUTION_DEPS, EXECUTION_QUERIES, EXECUTION_POLICY],
          useFactory: (deps: ExecutionDeps, queries: ExecutionQueries, policy: ExecutionPolicy) =>
            new RecoverStalledRuns(
              { ...deps, queries },
              { policy, engine: config.schedulerEngine, stallGraceMs: config.stallGraceMs },
            ),
        },
        {
          provide: ResyncScheduler,
          inject: [EXECUTION_DEPS, EXECUTION_QUERIES, EXECUTION_POLICY],
          useFactory: (deps: ExecutionDeps, queries: ExecutionQueries, policy: ExecutionPolicy) =>
            new ResyncScheduler(
              { ...deps, queries },
              { policy, engine: config.schedulerEngine, lookaheadMs: resyncLookaheadMs(config) },
            ),
        },
      ],
      exports: [
        ExecuteRun,
        RecoverStalledRuns,
        ResyncScheduler,
        EXECUTION_DEPS,
        EXECUTION_POLICY,
        EXECUTION_QUERIES,
        TASK_EXECUTORS,
      ],
    };
  }
}
