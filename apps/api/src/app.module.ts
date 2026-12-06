import { Module, type DynamicModule } from "@nestjs/common";
import type { ApiConfig } from "@sta/infrastructure";
import { ConfigModule } from "./composition/config.module.js";
import { FilesModule } from "./composition/files.module.js";
import { HealthModule } from "./composition/health.module.js";
import { ObservabilityModule } from "./composition/observability.module.js";
import { PersistenceModule } from "./composition/persistence.module.js";
import { SchedulesModule } from "./composition/schedules.module.js";
import { SchedulingModule } from "./composition/scheduling.module.js";
import { AllExceptionsFilter } from "./http/all-exceptions.filter.js";
import { DOMAIN_ERROR_STATUS, DOMAIN_ERROR_STATUS_MAP } from "./http/domain-error-status.js";
import { UPLOAD_LIMITS, type UploadLimits } from "./http/upload-limits.js";

/** Composition root of the HTTP api (Constitution I). */
@Module({})
export class AppModule {
  static forRoot(config: ApiConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        ObservabilityModule,
        PersistenceModule.forRoot(config),
        HealthModule.forRoot(config),
        SchedulingModule.forRoot(config),
        SchedulesModule.forRoot(config),
        FilesModule.forRoot(config),
      ],
      providers: [
        { provide: DOMAIN_ERROR_STATUS, useValue: DOMAIN_ERROR_STATUS_MAP },
        {
          provide: UPLOAD_LIMITS,
          useValue: {
            maxFiles: config.maxImportFiles,
            maxBytes: config.maxUploadMb * 1024 * 1024,
          } satisfies UploadLimits,
        },
        AllExceptionsFilter,
      ],
    };
  }
}
