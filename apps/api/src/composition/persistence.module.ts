import { Global, Inject, Injectable, Module, type DynamicModule, type OnModuleDestroy } from "@nestjs/common";
import { createPrismaClient, type ApiConfig, type PrismaClient } from "@sta/infrastructure";

/** DI token for the api's one shared Prisma client (readiness checks and the schedule adapters). */
export const PRISMA_CLIENT = Symbol("PRISMA_CLIENT");

/** Closes the shared client on shutdown. It connects lazily, so nothing connects at boot. */
@Injectable()
class PrismaLifecycle implements OnModuleDestroy {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async onModuleDestroy(): Promise<void> {
    await this.prisma.$disconnect();
  }
}

/**
 * Owns the database client so HealthModule and SchedulesModule share one pool (002 T036; moved
 * out of HealthModule without behaviour change).
 */
@Global()
@Module({})
export class PersistenceModule {
  static forRoot(config: ApiConfig): DynamicModule {
    return {
      module: PersistenceModule,
      providers: [
        {
          provide: PRISMA_CLIENT,
          useFactory: () =>
            createPrismaClient({
              databaseUrl: config.databaseUrl,
              connectionTimeoutMs: config.readinessCheckTimeoutMs,
            }),
        },
        PrismaLifecycle,
      ],
      exports: [PRISMA_CLIENT],
    };
  }
}
