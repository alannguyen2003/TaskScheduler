import { Module, type DynamicModule } from "@nestjs/common";
import type { WorkerConfig } from "@sta/infrastructure";
import { ConfigModule } from "./composition/config.module.js";
import { HealthModule } from "./composition/health.module.js";
import { ObservabilityModule } from "./composition/observability.module.js";

/** Composition root of the worker: a Nest application context, no HTTP (Constitution I). */
@Module({})
export class WorkerModule {
  static forRoot(config: WorkerConfig): DynamicModule {
    return {
      module: WorkerModule,
      imports: [ConfigModule.forRoot(config), ObservabilityModule, HealthModule.forRoot(config)],
    };
  }
}
