// T072 — written before the implementation (T075).
import { describe, expect, it } from "vitest";
import { formatConfigError } from "./format-config-error.js";
import { ConfigError, loadConfig } from "./load-config.js";
import { apiSchema } from "./schema.js";

const SENTINEL = "S3CRET-SENTINEL";

const error = new ConfigError([
  { variable: "DATABASE_URL", reason: "required" },
  { variable: "SCHEDULER_ENGINE", reason: "must be one of: bullmq, db" },
]);

describe("formatConfigError (FR-012, FR-013; data-model §1)", () => {
  it("renders a single-line fatal JSON record with every issue", () => {
    const { record } = formatConfigError("api", error);

    expect(record).not.toContain("\n");
    expect(JSON.parse(record)).toEqual({
      level: "fatal",
      event: "config.invalid",
      service: "api",
      issues: [
        { variable: "DATABASE_URL", reason: "required" },
        { variable: "SCHEDULER_ENGINE", reason: "must be one of: bullmq, db" },
      ],
      msg: "Invalid configuration",
    });
  });

  it("renders the human-readable block, one line per variable", () => {
    const { text } = formatConfigError("worker", error);

    expect(text).toBe(
      [
        'Invalid configuration for service "worker":',
        "  - DATABASE_URL: required",
        "  - SCHEDULER_ENGINE: must be one of: bullmq, db",
      ].join("\n"),
    );
  });

  it("never includes a received value, even when every variable carries a secret", () => {
    let thrown: unknown;
    try {
      loadConfig(apiSchema, {
        DATABASE_URL: `mysql://u:${SENTINEL}@h/db`,
        REDIS_URL: `http://u:${SENTINEL}@h`,
        SCHEDULER_ENGINE: SENTINEL,
        PORT: SENTINEL,
        LOG_LEVEL: SENTINEL,
      });
    } catch (caught) {
      thrown = caught;
    }
    expect(thrown).toBeInstanceOf(ConfigError);

    const { record, text } = formatConfigError("api", thrown as ConfigError);
    expect(record).not.toContain(SENTINEL);
    expect(text).not.toContain(SENTINEL);
    expect((JSON.parse(record) as { issues: unknown[] }).issues).toHaveLength(5);
  });
});
