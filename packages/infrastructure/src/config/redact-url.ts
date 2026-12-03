import type { BaseConfig } from "./schema.js";

/** Shown instead of a value that is not a URL, so nothing unparsed is ever logged. */
export const INVALID_URL = "[INVALID URL]";

/**
 * Masks the password of a connection string for logging (contracts/logging.md):
 * `postgresql://app:pw@h:5432/db` → `postgresql://app:****@h:5432/db`. The rest of the input is
 * kept verbatim (no URL normalisation); a URL without a password is returned unchanged.
 */
export function redactUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return INVALID_URL;
  }
  if (url.password === "") return value;
  // Replace the userinfo of the original string, so scheme, host and path stay exactly as given.
  return value.replace(/^([a-z][a-z0-9+.-]*:\/\/[^:@/]*):[^@/]*@/i, "$1:****@");
}

/**
 * The connection targets for a startup summary (`app.starting`), credentials masked. Redis is
 * listed only when the engine uses it.
 */
export function connectionTargets(config: BaseConfig): { database: string; redis?: string } {
  const database = redactUrl(config.databaseUrl);
  return config.schedulerEngine === "bullmq" && config.redisUrl !== undefined
    ? { database, redis: redactUrl(config.redisUrl) }
    : { database };
}
