import { writeSync } from "node:fs";
import {
  checkDirectories,
  ConfigError,
  formatConfigError,
  loadConfig,
  type ApiConfig,
  type ConfigSchema,
  type DirectoryEntry,
} from "@sta/infrastructure/config";

/** `EX_CONFIG` from sysexits.h: the configuration is invalid; nothing was started. */
export const EX_CONFIG = 78;

/** The directories the api needs at startup (004 research R13): it writes uploads. */
export function apiDirectories(config: ApiConfig): DirectoryEntry[] {
  return [{ variable: "UPLOADS_DIR", path: config.uploadsDir, writable: true }];
}

/**
 * Loads and validates the configuration, then checks the directories it names, or — on a `ConfigError` — prints every issue to stderr
 * (a fatal JSON record, then a human-readable block) and exits 78 before anything is created
 * (US4, FR-012–FR-014). Any other error is rethrown. Shared by main.ts and check-config.ts.
 */
export function loadConfigOrExit<TConfig>(
  service: string,
  schema: ConfigSchema<TConfig>,
  env: Readonly<Record<string, string | undefined>>,
  directories: (config: TConfig) => readonly DirectoryEntry[] = () => [],
): TConfig {
  try {
    const config = loadConfig(schema, env);
    const issues = checkDirectories(directories(config));
    if (issues.length > 0) throw new ConfigError(issues);
    return config;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    const { record, text } = formatConfigError(service, error);
    // Synchronous write: process.exit() must not cut the output short (stderr pipes are async on Windows).
    writeSync(2, `${record}\n${text}\n`);
    process.exit(EX_CONFIG);
  }
}
