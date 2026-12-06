import { Module, type DynamicModule, type Provider, type Type } from "@nestjs/common";
import {
  CLOCK,
  CORRELATION_CONTEXT,
  CreateSchedule,
  PushSchedule,
  PauseSchedule,
  ResumeSchedule,
  CancelSchedule,
  GetSchedule,
  ListRuns,
  ListSchedules,
  PreviewCron,
  CRON_CALCULATOR,
  CRON_DESCRIBER,
  HASHER,
  ID_GENERATOR,
  LOGGER,
  SCHEDULE_QUERIES,
  SCHEDULE_REPOSITORY,
  SCHEDULER,
  type Clock,
  type CorrelationContext,
  type CronCalculator,
  type CronDescriber,
  type Hasher,
  type IdGenerator,
  type Logger,
  type ScheduleDefaults,
  type ScheduleDeps,
  type ScheduleQueries,
  type ScheduleRepository,
  type SchedulerPort,
  type ScheduleUseCaseOptions,
} from "@sta/application";
import { createScheduleRequestSchemas } from "@sta/contracts";
import {
  CronstrueDescriber,
  PrismaScheduleQueries,
  PrismaScheduleRepository,
  type ApiConfig,
  type PrismaClient,
} from "@sta/infrastructure";
import { CronPreviewController } from "../schedules/cron-preview.controller.js";
import { ScheduleRequestParser } from "../schedules/schedule-request.parser.js";
import { SchedulesController } from "../schedules/schedules.controller.js";
import { PRISMA_CLIENT } from "./persistence.module.js";

/** DI token for the frozen `ScheduleDefaults` built from configuration (research R11). */
export const SCHEDULE_DEFAULTS = Symbol("SCHEDULE_DEFAULTS");
/** DI token for the bundle of ports every schedule write use case takes. */
export const SCHEDULE_DEPS = Symbol("SCHEDULE_DEPS");
/** DI token for `{ defaults, engine }`, the options of every schedule write use case. */
export const SCHEDULE_USE_CASE_OPTIONS = Symbol("SCHEDULE_USE_CASE_OPTIONS");

/** The only place configuration becomes schedule defaults (contracts/configuration.md §Wiring). */
export function scheduleDefaultsFrom(config: ApiConfig): ScheduleDefaults {
  return Object.freeze({
    timezone: config.defaultTimezone,
    maxAttempts: config.retryMaxAttempts,
    timeoutMsByType: Object.freeze({
      FILE_READ: config.timeoutFileReadMs,
      FILE_IMPORT: config.timeoutFileImportMs,
      FORM_FILL: config.timeoutFormFillMs,
      EMAIL: config.timeoutEmailMs,
    }),
    maxImportFiles: config.maxImportFiles,
  });
}

/** Persistence adapters, defaults and the shared port bundle. */
function infrastructureProviders(config: ApiConfig): Provider[] {
  return [
    {
      provide: SCHEDULE_REPOSITORY,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PrismaScheduleRepository(prisma),
    },
    {
      provide: SCHEDULE_QUERIES,
      inject: [PRISMA_CLIENT],
      useFactory: (prisma: PrismaClient) => new PrismaScheduleQueries(prisma),
    },
    { provide: SCHEDULE_DEFAULTS, useValue: scheduleDefaultsFrom(config) },
    {
      provide: SCHEDULE_USE_CASE_OPTIONS,
      inject: [SCHEDULE_DEFAULTS],
      useFactory: (defaults: ScheduleDefaults): ScheduleUseCaseOptions =>
        Object.freeze({ defaults, engine: config.schedulerEngine }),
    },
    {
      provide: SCHEDULE_DEPS,
      inject: [
        SCHEDULE_REPOSITORY,
        SCHEDULE_QUERIES,
        SCHEDULER,
        CRON_CALCULATOR,
        HASHER,
        CLOCK,
        ID_GENERATOR,
        LOGGER,
        CORRELATION_CONTEXT,
      ],
      useFactory: (
        repository: ScheduleRepository,
        queries: ScheduleQueries,
        scheduler: SchedulerPort,
        cron: CronCalculator,
        hasher: Hasher,
        clock: Clock,
        ids: IdGenerator,
        logger: Logger,
        correlation: CorrelationContext,
      ): ScheduleDeps => ({ repository, queries, scheduler, cron, hasher, clock, ids, logger, correlation }),
    },
    {
      // Built once from configuration, so a too-long file list is reported with every other
      // violation (research R2).
      provide: ScheduleRequestParser,
      useFactory: () =>
        new ScheduleRequestParser(createScheduleRequestSchemas({ maxImportFiles: config.maxImportFiles })),
    },
  ];
}

/** A write use case `new UseCase(deps, options)`, wired with `useFactory` (Constitution II). */
function writeUseCase<T>(
  useCase: Type<T> & (new (deps: ScheduleDeps, options: ScheduleUseCaseOptions) => T),
): Provider {
  return {
    provide: useCase,
    inject: [SCHEDULE_DEPS, SCHEDULE_USE_CASE_OPTIONS],
    useFactory: (deps: ScheduleDeps, options: ScheduleUseCaseOptions) => new useCase(deps, options),
  };
}

/** A read use case `new UseCase(queries)`. */
function readUseCase<T>(useCase: Type<T> & (new (queries: ScheduleQueries) => T)): Provider {
  return {
    provide: useCase,
    inject: [SCHEDULE_QUERIES],
    useFactory: (queries: ScheduleQueries) => new useCase(queries),
  };
}

/**
 * The Schedule API (feature 002): ports bound to their adapters and the use cases wired with
 * `useFactory`. Every write use case receives `engine: config.schedulerEngine` for its log records
 * (contracts/logging.md).
 */
@Module({})
export class SchedulesModule {
  static forRoot(config: ApiConfig): DynamicModule {
    return {
      module: SchedulesModule,
      controllers: [SchedulesController, CronPreviewController],
      providers: [
        ...infrastructureProviders(config),
        writeUseCase(CreateSchedule),
        writeUseCase(PushSchedule),
        writeUseCase(PauseSchedule),
        writeUseCase(ResumeSchedule),
        writeUseCase(CancelSchedule),
        readUseCase(ListSchedules),
        readUseCase(GetSchedule),
        readUseCase(ListRuns),
        // 005: the cron preview reuses the calculator creation uses (research R1–R3).
        { provide: CRON_DESCRIBER, useFactory: () => new CronstrueDescriber() },
        {
          provide: PreviewCron,
          inject: [CRON_CALCULATOR, CRON_DESCRIBER, CLOCK, SCHEDULE_DEFAULTS],
          useFactory: (
            cron: CronCalculator,
            describer: CronDescriber,
            clock: Clock,
            defaults: ScheduleDefaults,
          ) => new PreviewCron({ cron, describer, clock }, { defaultTimezone: defaults.timezone }),
        },
      ],
      exports: [SCHEDULE_REPOSITORY, SCHEDULE_QUERIES, SCHEDULE_DEFAULTS],
    };
  }
}
