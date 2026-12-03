import { Global, Module } from "@nestjs/common";
import { CLOCK, CORRELATION_CONTEXT, ID_GENERATOR, LOGGER, type CorrelationContext } from "@sta/application";
import {
  AlsCorrelationContext,
  PinoLogger,
  SystemClock,
  UuidV7IdGenerator,
  type WorkerConfig,
} from "@sta/infrastructure";
import { APP_CONFIG } from "./config.module.js";
import { NestLoggerAdapter } from "./nest-logger.adapter.js";

/** Cross-cutting adapters bound to their application ports (Constitution II). */
@Global()
@Module({
  providers: [
    { provide: CLOCK, useFactory: () => new SystemClock() },
    { provide: ID_GENERATOR, useFactory: () => new UuidV7IdGenerator() },
    { provide: CORRELATION_CONTEXT, useFactory: () => new AlsCorrelationContext() },
    {
      provide: LOGGER,
      inject: [APP_CONFIG, CORRELATION_CONTEXT],
      useFactory: (config: WorkerConfig, context: CorrelationContext) =>
        new PinoLogger({
          service: "worker",
          level: config.logLevel,
          pretty: config.logPretty,
          getCorrelationId: () => context.currentId(),
        }),
    },
    NestLoggerAdapter,
  ],
  exports: [CLOCK, ID_GENERATOR, CORRELATION_CONTEXT, LOGGER, NestLoggerAdapter],
})
export class ObservabilityModule {}
