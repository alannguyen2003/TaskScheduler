import { Global, Module, type DynamicModule } from "@nestjs/common";
import { CRON_CALCULATOR, HASHER, LOGGER, SCHEDULER, type Logger } from "@sta/application";
import { CronParserCalculator, LogOnlyScheduler, Sha256Hasher, type ApiConfig } from "@sta/infrastructure";

/**
 * Scheduler hand-off, cron evaluation and hashing (research R4, R5). In feature 002 both
 * `SCHEDULER_ENGINE` values use `LogOnlyScheduler`: runs stay `pending` in PostgreSQL until
 * feature 003 replaces this provider with the real engines and resyncs them.
 */
@Global()
@Module({})
export class SchedulingModule {
  static forRoot(config: ApiConfig): DynamicModule {
    return {
      module: SchedulingModule,
      providers: [
        {
          provide: SCHEDULER,
          inject: [LOGGER],
          useFactory: (logger: Logger) => new LogOnlyScheduler({ logger, engine: config.schedulerEngine }),
        },
        { provide: CRON_CALCULATOR, useFactory: () => new CronParserCalculator() },
        { provide: HASHER, useFactory: () => new Sha256Hasher() },
      ],
      exports: [SCHEDULER, CRON_CALCULATOR, HASHER],
    };
  }
}
