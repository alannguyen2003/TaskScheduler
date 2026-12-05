import { Global, Inject, Injectable, Module, type DynamicModule, type OnModuleDestroy } from "@nestjs/common";
import { createPrismaClient, type PrismaClient, type WorkerConfig } from "@sta/infrastructure";

/** DI token for the worker's one shared Prisma client (readiness, repository, DB engine). */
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
 * Owns the database client so readiness, execution and the DB engine share one pool (003 T056;
 * moved out of HealthModule without behaviour change, as the api did in 002).
 */
@Global()
@Module({})
export class PersistenceModule {
  static forRoot(config: WorkerConfig): DynamicModule {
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
