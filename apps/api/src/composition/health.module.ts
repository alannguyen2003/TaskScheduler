import {
  Inject,
  Injectable,
  Module,
  Optional,
  type DynamicModule,
  type OnModuleDestroy,
  type Provider,
} from "@nestjs/common";
import {
  CheckReadiness,
  CLOCK,
  HEALTH_INDICATORS,
  LOGGER,
  SCHEDULER_ENGINE,
  type Clock,
  type HealthIndicator,
  type Logger,
  type SchedulerEngine,
} from "@sta/application";
import {
  createRedisClient,
  engineHealthIndicator,
  PrismaHealthIndicator,
  type ApiConfig,
  type PrismaClient,
  type Redis,
} from "@sta/infrastructure";
import { HealthController } from "../health/health.controller.js";
import { PRISMA_CLIENT } from "./persistence.module.js";

export const REDIS_CLIENT = Symbol("REDIS_CLIENT");

/** Closes the Redis client on shutdown (the Prisma client belongs to PersistenceModule). */
@Injectable()
class RedisLifecycle implements OnModuleDestroy {
  constructor(@Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis) {}

  onModuleDestroy(): void {
    this.redis?.disconnect();
  }
}

/**
 * Readiness wiring (research R8). The `engine` check is the active engine's own `check` (003
 * FR-035): BullMQ pings Redis through its producer connection, the DB engine queries
 * PostgreSQL. The engine comes from the global SchedulingModule, the shared Prisma client from
 * the global PersistenceModule (002 T036). `REDIS_CLIENT` exists only with `bullmq`; the
 * readiness check no longer uses it.
 */
@Module({})
export class HealthModule {
  static forRoot(config: ApiConfig): DynamicModule {
    const timeoutMs = config.readinessCheckTimeoutMs;
    const redisProviders: Provider[] =
      config.schedulerEngine === "bullmq"
        ? [
            {
              provide: REDIS_CLIENT,
              inject: [LOGGER],
              useFactory: (logger: Logger) => {
                if (!config.redisUrl) throw new Error("REDIS_URL is required when SCHEDULER_ENGINE=bullmq");
                return createRedisClient({
                  redisUrl: config.redisUrl,
                  connectTimeoutMs: timeoutMs,
                  onError: (err) => logger.debug("redis.connection_error", { err }),
                });
              },
            },
          ]
        : [];

    return {
      module: HealthModule,
      controllers: [HealthController],
      providers: [
        ...redisProviders,
        {
          provide: HEALTH_INDICATORS,
          inject: [PRISMA_CLIENT, SCHEDULER_ENGINE],
          useFactory: (prisma: PrismaClient, engine: SchedulerEngine): HealthIndicator[] => [
            new PrismaHealthIndicator("database", prisma),
            engineHealthIndicator(engine),
          ],
        },
        {
          provide: CheckReadiness,
          inject: [HEALTH_INDICATORS, CLOCK, LOGGER],
          useFactory: (indicators: HealthIndicator[], clock: Clock, logger: Logger) =>
            new CheckReadiness(indicators, clock, logger, { timeoutMs, engine: config.schedulerEngine }),
        },
        RedisLifecycle,
      ],
      exports: [CheckReadiness],
    };
  }
}
