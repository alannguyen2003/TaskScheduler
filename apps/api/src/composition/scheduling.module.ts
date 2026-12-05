import { Global, Inject, Injectable, Module, type DynamicModule, type OnModuleDestroy } from "@nestjs/common";
import {
  CLOCK,
  CRON_CALCULATOR,
  HASHER,
  ID_GENERATOR,
  LOGGER,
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
  Sha256Hasher,
  type ApiConfig,
  type PrismaClient,
} from "@sta/infrastructure";
import { PRISMA_CLIENT } from "./persistence.module.js";

/** The api never consumes, so the consumer-side settings are placeholders (never read). */
const PRODUCER_ONLY = { concurrency: 1, pollIntervalMs: 1000, leaseMs: 60_000 } as const;

/** Closes the engine's own connections on shutdown (BullMQ; the DB engine uses the shared pool). */
@Injectable()
class EngineLifecycle implements OnModuleDestroy {
  constructor(@Inject(SCHEDULER_ENGINE) private readonly engine: SchedulerEngine) {}

  async onModuleDestroy(): Promise<void> {
    if (this.engine instanceof BullMqScheduler) await this.engine.close();
  }
}

/**
 * Scheduler hand-off, cron evaluation and hashing. `SCHEDULER_ENGINE` selects the engine
 * (FR-005); the api uses only its producer half (`SCHEDULER`) and its `check` for readiness,
 * and never calls `start`. BullMQ connects on first hand-off, not at boot.
 */
@Global()
@Module({})
export class SchedulingModule {
  static forRoot(config: ApiConfig): DynamicModule {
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
              return new DbPollingScheduler({ prisma, clock, ids, logger, ...PRODUCER_ONLY });
            }
            if (!config.redisUrl) throw new Error("REDIS_URL is required when SCHEDULER_ENGINE=bullmq");
            return new BullMqScheduler({
              redisUrl: config.redisUrl,
              clock,
              logger,
              concurrency: PRODUCER_ONLY.concurrency,
              connectTimeoutMs: config.readinessCheckTimeoutMs,
            });
          },
        },
        { provide: SCHEDULER, useExisting: SCHEDULER_ENGINE },
        { provide: CRON_CALCULATOR, useFactory: () => new CronParserCalculator() },
        { provide: HASHER, useFactory: () => new Sha256Hasher() },
        EngineLifecycle,
      ],
      exports: [SCHEDULER_ENGINE, SCHEDULER, CRON_CALCULATOR, HASHER],
    };
  }
}
