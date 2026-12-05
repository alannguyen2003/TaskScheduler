import { Global, Inject, Injectable, Module, type DynamicModule, type OnModuleDestroy } from "@nestjs/common";
import {
  CLOCK,
  CRON_CALCULATOR,
  ID_GENERATOR,
  LOGGER,
  RANDOM,
  SCHEDULER,
  SCHEDULER_ENGINE,
  type Clock,
  type IdGenerator,
  type Logger,
  type SchedulerEngine,
} from "@sta/application";
import {
  BullMqScheduler,
  CronParserCalculator,
  DbPollingScheduler,
  MathRandom,
  type PrismaClient,
  type WorkerConfig,
} from "@sta/infrastructure";
import { PRISMA_CLIENT } from "./persistence.module.js";

/**
 * Releases the engine's own resources when the context closes. The graceful shutdown has
 * already stopped intake and drained (research R13); this covers every other way of closing,
 * and BullMQ's producer connection.
 */
@Injectable()
class EngineLifecycle implements OnModuleDestroy {
  constructor(@Inject(SCHEDULER_ENGINE) private readonly engine: SchedulerEngine) {}

  async onModuleDestroy(): Promise<void> {
    if (this.engine instanceof BullMqScheduler) await this.engine.close();
    if (this.engine instanceof DbPollingScheduler) this.engine.abandon();
  }
}

/**
 * The engine `SCHEDULER_ENGINE` selects (FR-001, FR-005), as the consumer (`SCHEDULER_ENGINE`)
 * and as the producer the execution use cases hand off with (`SCHEDULER`, the same instance),
 * plus cron evaluation and randomness for backoff.
 */
@Global()
@Module({})
export class SchedulingModule {
  static forRoot(config: WorkerConfig): DynamicModule {
    return {
      module: SchedulingModule,
      providers: [
        {
          provide: SCHEDULER_ENGINE,
          inject: [PRISMA_CLIENT, CLOCK, ID_GENERATOR, LOGGER],
          useFactory: (
            prisma: PrismaClient,
            clock: Clock,
            ids: IdGenerator,
            logger: Logger,
          ): SchedulerEngine => {
            if (config.schedulerEngine === "db") {
              return new DbPollingScheduler({
                prisma,
                clock,
                ids,
                logger,
                concurrency: config.workerConcurrency,
                pollIntervalMs: config.dbPollIntervalMs,
                leaseMs: config.dbLeaseMs,
              });
            }
            if (!config.redisUrl) throw new Error("REDIS_URL is required when SCHEDULER_ENGINE=bullmq");
            return new BullMqScheduler({
              redisUrl: config.redisUrl,
              clock,
              logger,
              concurrency: config.workerConcurrency,
              connectTimeoutMs: config.readinessCheckTimeoutMs,
            });
          },
        },
        { provide: SCHEDULER, useExisting: SCHEDULER_ENGINE },
        { provide: CRON_CALCULATOR, useFactory: () => new CronParserCalculator() },
        { provide: RANDOM, useFactory: () => new MathRandom() },
        EngineLifecycle,
      ],
      exports: [SCHEDULER_ENGINE, SCHEDULER, CRON_CALCULATOR, RANDOM],
    };
  }
}
