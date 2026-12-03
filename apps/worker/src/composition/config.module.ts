import { Global, Module, type DynamicModule } from "@nestjs/common";
import type { WorkerConfig } from "@sta/infrastructure";

/** DI token for the validated, frozen `WorkerConfig` (FR-015: code gets config only through DI). */
export const APP_CONFIG = Symbol("APP_CONFIG");

@Global()
@Module({})
export class ConfigModule {
  static forRoot(config: WorkerConfig): DynamicModule {
    return {
      module: ConfigModule,
      providers: [{ provide: APP_CONFIG, useValue: config }],
      exports: [APP_CONFIG],
    };
  }
}
