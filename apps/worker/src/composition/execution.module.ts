import { Module, type DynamicModule } from "@nestjs/common";
import {
  CLOCK,
  CORRELATION_CONTEXT,
  CRON_CALCULATOR,
  EXECUTION_QUERIES,
  ExecuteRun,
  ID_GENERATOR,
  LOGGER,
  MapTaskExecutorRegistry,
  RANDOM,
  RecoverStalledRuns,
  ResyncScheduler,
  SCHEDULE_REPOSITORY,
  SCHEDULER,
  StubTaskExecutor,
  TASK_EXECUTORS,
  type Clock,
  type CorrelationContext,
  type CronCalculator,
  type ExecutionDeps,
  type ExecutionQueries,
  type IdGenerator,
  type Logger,
  type Random,
  type ScheduleRepository,
  type SchedulerPort,
  type TaskExecutorRegistry,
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

/** Resync hands off runs due within two intervals (research R10). */
export const resyncLookaheadMs = (config: WorkerConfig): number => 2 * config.resyncIntervalMs;

/**
 * Execution wiring (research R4, R9, R10, R14): the Prisma repository and execution queries, one
 * stub executor per task type (feature 004 swaps in real executors here, without touching
 * `ExecuteRun`), the execution policy built from config, and the use cases as plain classes.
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
          useFactory: () => new MapTaskExecutorRegistry(TASK_TYPES.map((type) => new StubTaskExecutor(type))),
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
