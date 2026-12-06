// T025 — written before the implementation (T026). Expected to fail until T026 lands.
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./load-config.js";
import { apiSchema, workerSchema } from "./schema.js";

const SENTINEL = "S3CRET-SENTINEL";

const validBase = {
  DATABASE_URL: "postgresql://app:app@localhost:5432/app",
  REDIS_URL: "redis://localhost:6379",
};

function issuesOf(fn: () => unknown): { variable: string; reason: string }[] {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return [...(error as ConfigError).issues];
  }
  throw new Error("expected loadConfig to throw ConfigError");
}

describe("loadConfig", () => {
  it("applies documented defaults and coerces typed values", () => {
    const config = loadConfig(apiSchema, validBase);

    expect(config).toMatchObject({
      nodeEnv: "development",
      logLevel: "info",
      logPretty: false,
      databaseUrl: validBase.DATABASE_URL,
      schedulerEngine: "bullmq",
      redisUrl: validBase.REDIS_URL,
      readinessCheckTimeoutMs: 2000,
      shutdownGraceMs: 10000,
      port: 3000,
      httpBodyLimitKb: 1024,
    });
  });

  it("coerces numbers and booleans from strings", () => {
    const config = loadConfig(apiSchema, { ...validBase, PORT: "8080", LOG_PRETTY: "true" });

    expect(config.port).toBe(8080);
    expect(config.logPretty).toBe(true);
  });

  it("requires REDIS_URL when SCHEDULER_ENGINE=bullmq (the default)", () => {
    expect(issuesOf(() => loadConfig(apiSchema, { DATABASE_URL: validBase.DATABASE_URL }))).toEqual([
      { variable: "REDIS_URL", reason: "required when SCHEDULER_ENGINE=bullmq" },
    ]);
  });

  it("does not require REDIS_URL when SCHEDULER_ENGINE=db", () => {
    const config = loadConfig(apiSchema, { DATABASE_URL: validBase.DATABASE_URL, SCHEDULER_ENGINE: "db" });

    expect(config.schedulerEngine).toBe("db");
    expect(config.redisUrl).toBeUndefined();
  });

  it("reports every invalid variable at once, with the contract's reason texts", () => {
    const issues = issuesOf(() =>
      loadConfig(apiSchema, {
        SCHEDULER_ENGINE: "kafka",
        PORT: "abc",
        LOG_LEVEL: "loud",
        REDIS_URL: "http://example.test",
      }),
    );

    expect(issues).toEqual(
      expect.arrayContaining([
        { variable: "DATABASE_URL", reason: "required" },
        { variable: "SCHEDULER_ENGINE", reason: "must be one of: bullmq, db" },
        { variable: "PORT", reason: "must be an integer between 1 and 65535" },
        { variable: "LOG_LEVEL", reason: "must be one of: fatal, error, warn, info, debug, trace, silent" },
        { variable: "REDIS_URL", reason: "must be a redis:// or rediss:// URL" },
      ]),
    );
    expect(issues).toHaveLength(5);
  });

  it("rejects a non-postgres DATABASE_URL and out-of-range integers", () => {
    const issues = issuesOf(() =>
      loadConfig(apiSchema, {
        ...validBase,
        DATABASE_URL: "mysql://x",
        READINESS_CHECK_TIMEOUT_MS: "50",
        HTTP_BODY_LIMIT_KB: "0",
      }),
    );

    expect(issues).toEqual(
      expect.arrayContaining([
        { variable: "DATABASE_URL", reason: "must be a postgres:// or postgresql:// URL" },
        { variable: "READINESS_CHECK_TIMEOUT_MS", reason: "must be an integer between 100 and 30000" },
        { variable: "HTTP_BODY_LIMIT_KB", reason: "must be an integer between 1 and 10240" },
      ]),
    );
  });

  it("never echoes a received value in any issue", () => {
    const issues = issuesOf(() =>
      loadConfig(apiSchema, {
        DATABASE_URL: `mysql://user:${SENTINEL}@host/db`,
        REDIS_URL: `http://${SENTINEL}`,
        SCHEDULER_ENGINE: SENTINEL,
        PORT: SENTINEL,
        LOG_LEVEL: SENTINEL,
        LOG_PRETTY: SENTINEL,
        NODE_ENV: SENTINEL,
      }),
    );

    expect(JSON.stringify(issues)).not.toContain(SENTINEL);
  });

  it("treats empty and blank strings as absent", () => {
    expect(issuesOf(() => loadConfig(apiSchema, { ...validBase, DATABASE_URL: "   " }))).toEqual([
      { variable: "DATABASE_URL", reason: "required" },
    ]);
    expect(loadConfig(apiSchema, { ...validBase, PORT: "" }).port).toBe(3000);
  });

  it("ignores variables no schema defines", () => {
    expect(() => loadConfig(apiSchema, { ...validBase, PATH: "/usr/bin", HOME: "/root" })).not.toThrow();
  });

  it("returns a frozen object", () => {
    expect(Object.isFrozen(loadConfig(apiSchema, validBase))).toBe(true);
  });

  it("gives the api PORT/HTTP_BODY_LIMIT_KB and the worker WORKER_HEARTBEAT_FILE", () => {
    const api = loadConfig(apiSchema, validBase);
    const worker = loadConfig(workerSchema, { ...validBase, WORKER_HEARTBEAT_FILE: "/tmp/hb" });

    expect(api).toHaveProperty("port");
    expect(api).not.toHaveProperty("heartbeatFile");
    expect(worker).toMatchObject({ heartbeatFile: "/tmp/hb" });
    expect(worker).not.toHaveProperty("port");
  });

  // 002 T003 — schedule defaults (specs/002-schedule-api/contracts/configuration.md).
  it("applies the 002 schedule defaults to the api only", () => {
    const api = loadConfig(apiSchema, validBase);
    const worker = loadConfig(workerSchema, validBase);

    expect(api).toMatchObject({
      defaultTimezone: "Asia/Ho_Chi_Minh",
      retryMaxAttempts: 3,
      timeoutFileReadMs: 10_000,
      timeoutFileImportMs: 60_000,
      timeoutFormFillMs: 5000,
      timeoutEmailMs: 15_000,
      maxImportFiles: 20,
    });
    expect(worker).not.toHaveProperty("defaultTimezone");
    expect(worker).not.toHaveProperty("maxImportFiles");
  });

  it("accepts valid 002 schedule overrides", () => {
    const api = loadConfig(apiSchema, {
      ...validBase,
      DEFAULT_TIMEZONE: "Europe/Berlin",
      RETRY_MAX_ATTEMPTS: "10",
      TIMEOUT_EMAIL_MS: "1000",
      MAX_IMPORT_FILES: "100",
    });

    expect(api).toMatchObject({
      defaultTimezone: "Europe/Berlin",
      retryMaxAttempts: 10,
      timeoutEmailMs: 1000,
      maxImportFiles: 100,
    });
  });

  it("rejects invalid 002 schedule variables with static reasons", () => {
    const issues = issuesOf(() =>
      loadConfig(apiSchema, {
        ...validBase,
        DEFAULT_TIMEZONE: `Mars/${SENTINEL}`,
        RETRY_MAX_ATTEMPTS: "0",
        TIMEOUT_FILE_READ_MS: "999",
        TIMEOUT_FILE_IMPORT_MS: "300001",
        TIMEOUT_FORM_FILL_MS: "1.5",
        TIMEOUT_EMAIL_MS: SENTINEL,
        MAX_IMPORT_FILES: "101",
      }),
    );

    expect(issues).toEqual([
      { variable: "DEFAULT_TIMEZONE", reason: "must be an IANA timezone name" },
      { variable: "RETRY_MAX_ATTEMPTS", reason: "must be an integer between 1 and 10" },
      { variable: "TIMEOUT_FILE_READ_MS", reason: "must be an integer between 1000 and 300000" },
      { variable: "TIMEOUT_FILE_IMPORT_MS", reason: "must be an integer between 1000 and 300000" },
      { variable: "TIMEOUT_FORM_FILL_MS", reason: "must be an integer between 1000 and 300000" },
      { variable: "TIMEOUT_EMAIL_MS", reason: "must be an integer between 1000 and 300000" },
      { variable: "MAX_IMPORT_FILES", reason: "must be an integer between 1 and 100" },
    ]);
    expect(JSON.stringify(issues)).not.toContain(SENTINEL);
  });

  it("requires WORKER_HEARTBEAT_FILE to be absolute when set", () => {
    expect(
      issuesOf(() => loadConfig(workerSchema, { ...validBase, WORKER_HEARTBEAT_FILE: "relative/hb" })),
    ).toEqual([{ variable: "WORKER_HEARTBEAT_FILE", reason: "must be an absolute path" }]);
  });

  // 003 T004 — worker execution settings (specs/003-scheduler-engine/contracts/configuration.md).
  it("applies the 003 worker defaults, including a 30 s shutdown grace for the worker only", () => {
    const worker = loadConfig(workerSchema, validBase);
    const api = loadConfig(apiSchema, validBase);

    expect(worker).toMatchObject({
      workerConcurrency: 5,
      retryBaseDelayMs: 2000,
      retryMaxDelayMs: 60_000,
      stallGraceMs: 30_000,
      resyncIntervalMs: 60_000,
      misfirePolicy: "fire_once",
      misfireThresholdMs: 60_000,
      dbPollIntervalMs: 1000,
      dbLeaseMs: 60_000,
      shutdownGraceMs: 30_000,
    });
    expect(api.shutdownGraceMs).toBe(10_000);
  });

  it("does not give the api any 003 worker setting", () => {
    const api = loadConfig(apiSchema, { ...validBase, WORKER_CONCURRENCY: "7", MISFIRE_POLICY: "skip" });

    for (const key of [
      "workerConcurrency",
      "retryBaseDelayMs",
      "retryMaxDelayMs",
      "stallGraceMs",
      "resyncIntervalMs",
      "misfirePolicy",
      "misfireThresholdMs",
      "dbPollIntervalMs",
      "dbLeaseMs",
    ]) {
      expect(api).not.toHaveProperty(key);
    }
  });

  it("accepts the 003 worker settings at their bounds", () => {
    const low = loadConfig(workerSchema, {
      ...validBase,
      WORKER_CONCURRENCY: "1",
      RETRY_BASE_DELAY_MS: "100",
      RETRY_MAX_DELAY_MS: "1000",
      STALL_GRACE_MS: "1000",
      RESYNC_INTERVAL_MS: "1000",
      MISFIRE_POLICY: "skip",
      MISFIRE_THRESHOLD_MS: "1000",
      DB_POLL_INTERVAL_MS: "100",
      DB_LEASE_MS: "1000",
    });
    const high = loadConfig(workerSchema, {
      ...validBase,
      WORKER_CONCURRENCY: "100",
      RETRY_BASE_DELAY_MS: "600000",
      RETRY_MAX_DELAY_MS: "3600000",
      STALL_GRACE_MS: "600000",
      RESYNC_INTERVAL_MS: "3600000",
      MISFIRE_THRESHOLD_MS: "86400000",
      DB_POLL_INTERVAL_MS: "60000",
      DB_LEASE_MS: "3600000",
    });

    expect(low).toMatchObject({
      workerConcurrency: 1,
      retryBaseDelayMs: 100,
      misfirePolicy: "skip",
      dbPollIntervalMs: 100,
    });
    expect(high).toMatchObject({
      workerConcurrency: 100,
      misfireThresholdMs: 86_400_000,
      dbLeaseMs: 3_600_000,
    });
  });

  it("rejects invalid 003 worker settings with static reasons, for either engine", () => {
    const invalid = {
      WORKER_CONCURRENCY: "0",
      RETRY_BASE_DELAY_MS: "99",
      RETRY_MAX_DELAY_MS: "3600001",
      STALL_GRACE_MS: "999",
      RESYNC_INTERVAL_MS: SENTINEL,
      MISFIRE_POLICY: `never-${SENTINEL}`,
      MISFIRE_THRESHOLD_MS: "86400001",
      DB_POLL_INTERVAL_MS: "99",
      DB_LEASE_MS: "1.5",
    };
    const expected = [
      { variable: "WORKER_CONCURRENCY", reason: "must be an integer between 1 and 100" },
      { variable: "RETRY_BASE_DELAY_MS", reason: "must be an integer between 100 and 600000" },
      { variable: "RETRY_MAX_DELAY_MS", reason: "must be an integer between 1000 and 3600000" },
      { variable: "STALL_GRACE_MS", reason: "must be an integer between 1000 and 600000" },
      { variable: "RESYNC_INTERVAL_MS", reason: "must be an integer between 1000 and 3600000" },
      { variable: "MISFIRE_POLICY", reason: "must be one of: fire_once, skip" },
      { variable: "MISFIRE_THRESHOLD_MS", reason: "must be an integer between 1000 and 86400000" },
      { variable: "DB_POLL_INTERVAL_MS", reason: "must be an integer between 100 and 60000" },
      { variable: "DB_LEASE_MS", reason: "must be an integer between 1000 and 3600000" },
    ];

    for (const engine of ["bullmq", "db"]) {
      const issues = issuesOf(() =>
        loadConfig(workerSchema, { ...validBase, SCHEDULER_ENGINE: engine, ...invalid }),
      );
      expect(issues).toEqual(expected);
      expect(JSON.stringify(issues)).not.toContain(SENTINEL);
    }
  });

  // 004 T010 — task handler settings (specs/004-task-handlers/contracts/configuration.md).
  it("applies the 004 defaults: upload settings to both services, read area and SMTP to the worker only", () => {
    const worker = loadConfig(workerSchema, validBase);
    const api = loadConfig(apiSchema, validBase);

    expect(worker).toMatchObject({
      filesBaseDir: "/data/files",
      uploadsDir: "/data/uploads",
      maxUploadMb: 10,
      smtpHost: "localhost",
      smtpPort: 1025,
      smtpFrom: "scheduler@local.test",
    });
    expect(api).toMatchObject({ uploadsDir: "/data/uploads", maxUploadMb: 10, maxImportFiles: 20 });
    for (const key of ["filesBaseDir", "smtpHost", "smtpPort", "smtpFrom"])
      expect(api).not.toHaveProperty(key);
  });

  it("accepts valid 004 settings at their bounds", () => {
    const low = loadConfig(workerSchema, {
      ...validBase,
      FILES_BASE_DIR: "/srv/files",
      UPLOADS_DIR: "/srv/uploads",
      MAX_UPLOAD_MB: "1",
      SMTP_HOST: "mailpit",
      SMTP_PORT: "1",
      SMTP_FROM: "noreply@example.test",
    });
    const high = loadConfig(workerSchema, { ...validBase, MAX_UPLOAD_MB: "100", SMTP_PORT: "65535" });

    expect(low).toMatchObject({
      filesBaseDir: "/srv/files",
      uploadsDir: "/srv/uploads",
      maxUploadMb: 1,
      smtpHost: "mailpit",
      smtpPort: 1,
      smtpFrom: "noreply@example.test",
    });
    expect(high).toMatchObject({ maxUploadMb: 100, smtpPort: 65_535 });
  });

  it("rejects invalid 004 settings with static reasons that never echo the value", () => {
    const issues = issuesOf(() =>
      loadConfig(workerSchema, {
        ...validBase,
        FILES_BASE_DIR: `relative/${SENTINEL}`,
        UPLOADS_DIR: `./${SENTINEL}`,
        MAX_UPLOAD_MB: "101",
        SMTP_HOST: `bad host ${SENTINEL}`,
        SMTP_PORT: "0",
        SMTP_FROM: `not-an-email-${SENTINEL}`,
      }),
    );

    expect(issues).toEqual([
      { variable: "FILES_BASE_DIR", reason: "must be an absolute path" },
      { variable: "UPLOADS_DIR", reason: "must be an absolute path" },
      { variable: "MAX_UPLOAD_MB", reason: "must be an integer between 1 and 100" },
      { variable: "SMTP_HOST", reason: "must be a host name or IP address" },
      { variable: "SMTP_PORT", reason: "must be an integer between 1 and 65535" },
      { variable: "SMTP_FROM", reason: "must be an email address" },
    ]);
    expect(JSON.stringify(issues)).not.toContain(SENTINEL);
  });

  it("refuses a non-local SMTP_HOST outside production (FR-032)", () => {
    for (const nodeEnv of ["development", "test", undefined]) {
      expect(
        issuesOf(() =>
          loadConfig(workerSchema, { ...validBase, NODE_ENV: nodeEnv, SMTP_HOST: "smtp.example.com" }),
        ),
      ).toEqual([
        {
          variable: "SMTP_HOST",
          reason: "must be a local mail host outside production (localhost, 127.0.0.1, ::1, mailpit)",
        },
      ]);
    }
  });

  it("accepts the local mail hosts in every environment, and any host in production", () => {
    for (const nodeEnv of ["development", "test", "production"]) {
      for (const host of ["localhost", "127.0.0.1", "::1", "mailpit", "MAILPIT"]) {
        expect(loadConfig(workerSchema, { ...validBase, NODE_ENV: nodeEnv, SMTP_HOST: host }).smtpHost).toBe(
          host,
        );
      }
    }
    expect(
      loadConfig(workerSchema, { ...validBase, NODE_ENV: "production", SMTP_HOST: "smtp.example.com" })
        .smtpHost,
    ).toBe("smtp.example.com");
  });
});
