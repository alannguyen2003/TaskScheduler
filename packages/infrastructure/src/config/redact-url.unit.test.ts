// T080 — written before the implementation (T082).
import { describe, expect, it } from "vitest";
import { connectionTargets, redactUrl } from "./redact-url.js";
import type { BaseConfig } from "./schema.js";

describe("redactUrl (contracts/logging.md: connection strings in startup summaries)", () => {
  it("masks the password and keeps everything else", () => {
    expect(redactUrl("postgresql://app:pw@h:5432/db")).toBe("postgresql://app:****@h:5432/db");
  });

  it("masks a password given without a user name", () => {
    expect(redactUrl("redis://:S3CRET@redis:6379")).toBe("redis://:****@redis:6379");
  });

  it("leaves a URL without credentials unchanged", () => {
    expect(redactUrl("redis://redis:6379")).toBe("redis://redis:6379");
    expect(redactUrl("postgresql://app@h:5432/db")).toBe("postgresql://app@h:5432/db");
  });

  it("never echoes an unparsable value", () => {
    expect(redactUrl("not a url :S3CRET@")).toBe("[INVALID URL]");
  });
});

describe("connectionTargets (app.starting summary)", () => {
  const base: BaseConfig = {
    nodeEnv: "production",
    logLevel: "info",
    logPretty: false,
    databaseUrl: "postgresql://app:S3CRET@postgres:5432/app",
    schedulerEngine: "bullmq",
    redisUrl: "redis://:S3CRET@redis:6379",
    readinessCheckTimeoutMs: 2000,
    shutdownGraceMs: 10_000,
  };

  it("lists database and redis, masked, for the bullmq engine", () => {
    expect(connectionTargets(base)).toEqual({
      database: "postgresql://app:****@postgres:5432/app",
      redis: "redis://:****@redis:6379",
    });
  });

  it("omits redis for the db engine", () => {
    expect(connectionTargets({ ...base, schedulerEngine: "db" })).toEqual({
      database: "postgresql://app:****@postgres:5432/app",
    });
  });
});
