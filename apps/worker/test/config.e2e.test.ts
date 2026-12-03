// T074 — the worker refuses to start with bad configuration (US4, FR-012–FR-014, SC-006).
import { describe, expect, it } from "vitest";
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
});
