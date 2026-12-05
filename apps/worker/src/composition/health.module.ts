import { Module, type DynamicModule } from "@nestjs/common";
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
  engineHealthIndicator,
  PrismaHealthIndicator,
  type PrismaClient,
  type WorkerConfig,
} from "@sta/infrastructure";
import { PRISMA_CLIENT } from "./persistence.module.js";

/**
 * Readiness wiring for the worker's startup probe (research R8); same rules as the api. The
 * `engine` check is the active engine's own `check` (003 FR-035), so the worker holds no Redis
 * client of its own. The engine comes from the global SchedulingModule, the shared Prisma client
 * from the global PersistenceModule (003 T056).
 */
@Module({})
export class HealthModule {
  static forRoot(config: WorkerConfig): DynamicModule {
    const timeoutMs = config.readinessCheckTimeoutMs;
    return {
      module: HealthModule,
      providers: [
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
      ],
      exports: [CheckReadiness],
    };
  }
}
