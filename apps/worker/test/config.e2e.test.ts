// T074 — the worker refuses to start with bad configuration (US4, FR-012–FR-014, SC-006).
// 003 T088 — the same for an unknown engine and each invalid 003 worker setting.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { jsonLines, runEntry } from "../../api/test/support/run-entry.js";

const SENTINEL = "S3CRET-SENTINEL";

describe("apps/worker/src/main.ts with bad configuration", () => {
  it("exits 78 within 5 s, naming every bad variable and no secret value, starting nothing", async () => {
    const run = await runEntry("apps/worker/src/main.ts", {
      DATABASE_URL: "",
      SCHEDULER_ENGINE: "kafka",
      WORKER_HEARTBEAT_FILE: "relative/path",
      REDIS_URL: `redis://u:${SENTINEL}@x`,
    });

    expect(run.code).toBe(78);
    expect(run.durationMs).toBeLessThan(5000);
    for (const variable of ["DATABASE_URL", "SCHEDULER_ENGINE", "WORKER_HEARTBEAT_FILE"]) {
      expect(run.stderr).toContain(variable);
    }
    expect(run.stderr).not.toContain(SENTINEL);
    expect(run.stdout).toBe("");

    const [record] = jsonLines(run.stderr);
    expect(record).toMatchObject({ level: "fatal", event: "config.invalid", service: "worker" });
    expect(run.stderr).toContain('Invalid configuration for service "worker":');
  });

  // A valid configuration apart from the one variable under test.
  const VALID = { DATABASE_URL: "postgresql://u:p@127.0.0.1:1/db", SCHEDULER_ENGINE: "db" };

  it.each([
    ["SCHEDULER_ENGINE", "kafka", "must be one of"],
    ["WORKER_CONCURRENCY", "0", "between 1 and 100"],
    ["RETRY_BASE_DELAY_MS", "50", "between 100 and 600000"],
    ["RETRY_MAX_DELAY_MS", "soon", "integer"],
    ["STALL_GRACE_MS", "999", "between 1000 and 600000"],
    ["RESYNC_INTERVAL_MS", "3600001", "between 1000 and 3600000"],
    ["MISFIRE_POLICY", "never", "must be one of: fire_once, skip"],
    ["MISFIRE_THRESHOLD_MS", "-1", "between 1000 and 86400000"],
    ["DB_POLL_INTERVAL_MS", "99", "between 100 and 60000"],
    ["DB_LEASE_MS", "1.5", "integer"],
  ])("exits 78 when %s=%s, naming the variable and the reason", async (variable, value, reason) => {
    const run = await runEntry("apps/worker/src/main.ts", { ...VALID, [variable]: value });

    expect(run.code).toBe(78);
    expect(run.stderr).toContain(variable);
    expect(run.stderr).toContain(reason);
    expect(jsonLines(run.stderr)[0]).toMatchObject({ level: "fatal", event: "config.invalid" });
  });
});

// 004 T014 (research R13): both file areas are checked right after the configuration is loaded.
describe("apps/worker/src/main.ts with missing file areas", () => {
  const root = mkdtempSync(join(tmpdir(), "sta-worker-config-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("exits 78 naming every missing directory, never the path, starting nothing", async () => {
    const run = await runEntry("apps/worker/src/main.ts", {
      DATABASE_URL: "postgresql://u:p@127.0.0.1:1/db",
      SCHEDULER_ENGINE: "db",
      FILES_BASE_DIR: join(root, `files-${SENTINEL}`),
      UPLOADS_DIR: join(root, `uploads-${SENTINEL}`),
    });

    expect(run.code).toBe(78);
    expect(run.stderr).toContain("FILES_BASE_DIR: directory does not exist");
    expect(run.stderr).toContain("UPLOADS_DIR: directory does not exist");
    expect(run.stderr).not.toContain(SENTINEL);
    expect(run.stdout).toBe("");
    expect(jsonLines(run.stderr)[0]).toMatchObject({
      level: "fatal",
      event: "config.invalid",
      service: "worker",
    });
  });
});
