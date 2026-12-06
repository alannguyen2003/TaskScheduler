import { isIP } from "node:net";
import { isAbsolute, join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";

// Every schema carries an explicit, static error message, so a validation issue can never echo
// the received value (FR-013). The canonical variable list is contracts/configuration.md.

const required = "required";

/** A string variable: absent → "required" (or the default), present but invalid → `invalid`. */
const text = (invalid: string, accept: (value: string) => boolean) =>
  z
    .string({ error: (issue) => (issue.input === undefined ? required : invalid) })
    .refine(accept, { error: invalid });

const oneOf = <const T extends readonly [string, ...string[]]>(values: T) =>
  z.enum(values, {
    error: (issue) => (issue.input === undefined ? required : `must be one of: ${values.join(", ")}`),
  });

const integer = (min: number, max: number) => {
  const message = `must be an integer between ${min} and ${max}`;
  return z.coerce
    .number({ error: message })
    .int({ error: message })
    .min(min, { error: message })
    .max(max, { error: message });
};

const urlWithScheme = (schemes: readonly string[], invalid: string) =>
  text(invalid, (value) => {
    try {
      return schemes.includes(new URL(value).protocol);
    } catch {
      return false;
    }
  });

/** An IANA name the runtime's `Intl` accepts (an unknown name throws `RangeError`). */
function isIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** A DNS host name (RFC 1123 labels) or an IPv4/IPv6 address. */
const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;
function isHost(value: string): boolean {
  return isIP(value) !== 0 || HOST_NAME.test(value);
}

/** Mail hosts allowed outside production (FR-032): only a local catcher such as Mailpit. */
export const LOCAL_MAIL_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "::1", "mailpit"];

const absolutePath = (fallback: string) => text("must be an absolute path", isAbsolute).default(fallback);
const emailAddress = text("must be an email address", (value) => z.email().safeParse(value).success);

// 004 upload settings, shared by the api (multer limits) and the worker (path-import size limit).
const uploads = {
  UPLOADS_DIR: { key: "uploadsDir", schema: absolutePath("/data/uploads") },
  MAX_UPLOAD_MB: { key: "maxUploadMb", schema: integer(1, 100).default(10) },
} as const satisfies Record<string, VariableSpec>;

const timeoutMs = (fallback: number) => integer(1000, 300_000).default(fallback);

const databaseUrl = urlWithScheme(["postgres:", "postgresql:"], "must be a postgres:// or postgresql:// URL");
const redisUrl = urlWithScheme(["redis:", "rediss:"], "must be a redis:// or rediss:// URL");

/** One environment variable: its typed field name and the schema that parses it. */
export interface VariableSpec {
  readonly key: string;
  readonly schema: z.ZodType;
}

const base = {
  NODE_ENV: { key: "nodeEnv", schema: oneOf(["development", "test", "production"]).default("development") },
  LOG_LEVEL: {
    key: "logLevel",
    schema: oneOf(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  },
  LOG_PRETTY: {
    key: "logPretty",
    schema: oneOf(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
  },
  DATABASE_URL: { key: "databaseUrl", schema: databaseUrl },
  SCHEDULER_ENGINE: { key: "schedulerEngine", schema: oneOf(["bullmq", "db"]).default("bullmq") },
  REDIS_URL: { key: "redisUrl", schema: redisUrl.optional() },
  READINESS_CHECK_TIMEOUT_MS: { key: "readinessCheckTimeoutMs", schema: integer(100, 30_000).default(2000) },
  SHUTDOWN_GRACE_MS: { key: "shutdownGraceMs", schema: integer(1000, 120_000).default(10_000) },
} as const satisfies Record<string, VariableSpec>;

const api = {
  ...base,
  PORT: { key: "port", schema: integer(1, 65_535).default(3000) },
  HTTP_BODY_LIMIT_KB: { key: "httpBodyLimitKb", schema: integer(1, 10_240).default(1024) },
  // 002 schedule defaults (specs/002-schedule-api/contracts/configuration.md). Ranges equal the
  // per-schedule override ranges, so a stored default is always a valid override.
  DEFAULT_TIMEZONE: {
    key: "defaultTimezone",
    schema: text("must be an IANA timezone name", isIanaTimezone).default("Asia/Ho_Chi_Minh"),
  },
  RETRY_MAX_ATTEMPTS: { key: "retryMaxAttempts", schema: integer(1, 10).default(3) },
  TIMEOUT_FILE_READ_MS: { key: "timeoutFileReadMs", schema: timeoutMs(10_000) },
  TIMEOUT_FILE_IMPORT_MS: { key: "timeoutFileImportMs", schema: timeoutMs(60_000) },
  TIMEOUT_FORM_FILL_MS: { key: "timeoutFormFillMs", schema: timeoutMs(5000) },
  TIMEOUT_EMAIL_MS: { key: "timeoutEmailMs", schema: timeoutMs(15_000) },
  MAX_IMPORT_FILES: { key: "maxImportFiles", schema: integer(1, 100).default(20) },
  // 004 task handlers (specs/004-task-handlers/contracts/configuration.md).
  ...uploads,
} as const satisfies Record<string, VariableSpec>;

const worker = {
  ...base,
  // The worker drains in-flight attempts on shutdown, so its default is longer (003 research R13).
  SHUTDOWN_GRACE_MS: { key: "shutdownGraceMs", schema: integer(1000, 120_000).default(30_000) },
  WORKER_HEARTBEAT_FILE: {
    key: "heartbeatFile",
    schema: text("must be an absolute path", isAbsolute).default(join(tmpdir(), "sta-worker.heartbeat")),
  },
  // 003 execution settings (specs/003-scheduler-engine/contracts/configuration.md). The DB-engine
  // settings are validated for both engines, so one .env works when the engine is switched.
  WORKER_CONCURRENCY: { key: "workerConcurrency", schema: integer(1, 100).default(5) },
  RETRY_BASE_DELAY_MS: { key: "retryBaseDelayMs", schema: integer(100, 600_000).default(2000) },
  RETRY_MAX_DELAY_MS: { key: "retryMaxDelayMs", schema: integer(1000, 3_600_000).default(60_000) },
  STALL_GRACE_MS: { key: "stallGraceMs", schema: integer(1000, 600_000).default(30_000) },
  RESYNC_INTERVAL_MS: { key: "resyncIntervalMs", schema: integer(1000, 3_600_000).default(60_000) },
  MISFIRE_POLICY: { key: "misfirePolicy", schema: oneOf(["fire_once", "skip"]).default("fire_once") },
  MISFIRE_THRESHOLD_MS: { key: "misfireThresholdMs", schema: integer(1000, 86_400_000).default(60_000) },
  DB_POLL_INTERVAL_MS: { key: "dbPollIntervalMs", schema: integer(100, 60_000).default(1000) },
  DB_LEASE_MS: { key: "dbLeaseMs", schema: integer(1000, 3_600_000).default(60_000) },
  // 004 task handlers (specs/004-task-handlers/contracts/configuration.md). SMTP_HOST is also
  // checked against LOCAL_MAIL_HOSTS outside production, in loadConfig (a cross-field rule).
  FILES_BASE_DIR: { key: "filesBaseDir", schema: absolutePath("/data/files") },
  ...uploads,
  SMTP_HOST: {
    key: "smtpHost",
    schema: text("must be a host name or IP address", isHost).default("localhost"),
  },
  SMTP_PORT: { key: "smtpPort", schema: integer(1, 65_535).default(1025) },
  SMTP_FROM: { key: "smtpFrom", schema: emailAddress.default("scheduler@local.test") },
} as const satisfies Record<string, VariableSpec>;

export interface BaseConfig {
  readonly nodeEnv: "development" | "test" | "production";
  readonly logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
  readonly logPretty: boolean;
  readonly databaseUrl: string;
  readonly schedulerEngine: "bullmq" | "db";
  readonly redisUrl: string | undefined;
  readonly readinessCheckTimeoutMs: number;
  readonly shutdownGraceMs: number;
}

export interface ApiConfig extends BaseConfig {
  readonly port: number;
  readonly httpBodyLimitKb: number;
  readonly defaultTimezone: string;
  readonly retryMaxAttempts: number;
  readonly timeoutFileReadMs: number;
  readonly timeoutFileImportMs: number;
  readonly timeoutFormFillMs: number;
  readonly timeoutEmailMs: number;
  readonly maxImportFiles: number;
  readonly uploadsDir: string;
  readonly maxUploadMb: number;
}

export interface WorkerConfig extends BaseConfig {
  readonly heartbeatFile: string;
  readonly workerConcurrency: number;
  readonly retryBaseDelayMs: number;
  readonly retryMaxDelayMs: number;
  readonly stallGraceMs: number;
  readonly resyncIntervalMs: number;
  readonly misfirePolicy: "fire_once" | "skip";
  readonly misfireThresholdMs: number;
  readonly dbPollIntervalMs: number;
  readonly dbLeaseMs: number;
  readonly filesBaseDir: string;
  readonly uploadsDir: string;
  readonly maxUploadMb: number;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly smtpFrom: string;
}

/** A service's configuration schema: its variables and the typed config they produce. */
export interface ConfigSchema<TConfig> {
  readonly variables: Readonly<Record<string, VariableSpec>>;
  /** Phantom marker carrying the config type; never read at runtime. */
  readonly _config?: TConfig;
}

export const apiSchema: ConfigSchema<ApiConfig> = { variables: api };
export const workerSchema: ConfigSchema<WorkerConfig> = { variables: worker };
