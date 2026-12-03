import { writeSync } from "node:fs";
import { ConfigError, formatConfigError, loadConfig, type ConfigSchema } from "@sta/infrastructure/config";

/** `EX_CONFIG` from sysexits.h: the configuration is invalid; nothing was started. */
export const EX_CONFIG = 78;

/**
 * Loads and validates the configuration, or — on a `ConfigError` — prints every issue to stderr
 * (a fatal JSON record, then a human-readable block) and exits 78 before anything is created
 * (US4, FR-012–FR-014). Any other error is rethrown. Shared by main.ts and check-config.ts.
 */
export function loadConfigOrExit<TConfig>(
  service: string,
  schema: ConfigSchema<TConfig>,
  env: Readonly<Record<string, string | undefined>>,
): TConfig {
  try {
    return loadConfig(schema, env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    const { record, text } = formatConfigError(service, error);
    // Synchronous write: process.exit() must not cut the output short (stderr pipes are async on Windows).
    writeSync(2, `${record}\n${text}\n`);
    process.exit(EX_CONFIG);
  }
}
