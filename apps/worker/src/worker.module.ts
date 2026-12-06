import { Module, type DynamicModule } from "@nestjs/common";
import type { WorkerConfig } from "@sta/infrastructure";
import { ConfigModule } from "./composition/config.module.js";
import { ExecutionModule } from "./composition/execution.module.js";
import { FilesModule } from "./composition/files.module.js";
import { HealthModule } from "./composition/health.module.js";
import { ObservabilityModule } from "./composition/observability.module.js";
import { PersistenceModule } from "./composition/persistence.module.js";
import { SchedulingModule } from "./composition/scheduling.module.js";

/** Composition root of the worker: a Nest application context, no HTTP (Constitution I). */
@Module({})
export class WorkerModule {
  static forRoot(config: WorkerConfig): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        ConfigModule.forRoot(config),
        ObservabilityModule,
        PersistenceModule.forRoot(config),
        FilesModule.forRoot(config),
        HealthModule.forRoot(config),
        SchedulingModule.forRoot(config),
        ExecutionModule.forRoot(config),
      ],
    };
  }
}
