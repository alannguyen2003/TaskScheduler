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
  type Clock,
  type HealthIndicator,
  type Logger,
} from "@sta/application";
import {
  createPrismaClient,
  createRedisClient,
  PrismaHealthIndicator,
  RedisHealthIndicator,
  type ApiConfig,
  type PrismaClient,
  type Redis,
} from "@sta/infrastructure";
import { HealthController } from "../health/health.controller.js";

export const PRISMA_CLIENT = Symbol("PRISMA_CLIENT");
export const REDIS_CLIENT = Symbol("REDIS_CLIENT");

/** Closes the shared clients on shutdown. Clients connect lazily, so nothing connects at boot. */
@Injectable()
class ConnectionsLifecycle implements OnModuleDestroy {
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.redis?.disconnect();
    await this.prisma.$disconnect();
  }
}

/**
 * Readiness wiring (research R8). The engine check targets the selected engine's backing store:
 * Redis for `bullmq`, the database itself for `db` (no Redis client is created then).
 * Feature 003 replaces the engine indicator with `SchedulerPort.health()`.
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
        {
          provide: PRISMA_CLIENT,
          useFactory: () =>
            createPrismaClient({ databaseUrl: config.databaseUrl, connectionTimeoutMs: timeoutMs }),
        },
        ...redisProviders,
        {
          provide: HEALTH_INDICATORS,
          inject: [PRISMA_CLIENT, { token: REDIS_CLIENT, optional: true }],
          useFactory: (prisma: PrismaClient, redis?: Redis): HealthIndicator[] => [
            new PrismaHealthIndicator("database", prisma),
            redis ? new RedisHealthIndicator("engine", redis) : new PrismaHealthIndicator("engine", prisma),
          ],
        },
        {
          provide: CheckReadiness,
          inject: [HEALTH_INDICATORS, CLOCK, LOGGER],
          useFactory: (indicators: HealthIndicator[], clock: Clock, logger: Logger) =>
            new CheckReadiness(indicators, clock, logger, { timeoutMs, engine: config.schedulerEngine }),
        },
        ConnectionsLifecycle,
      ],
      exports: [CheckReadiness, PRISMA_CLIENT],
    };
  }
}
