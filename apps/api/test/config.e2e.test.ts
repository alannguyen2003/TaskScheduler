// T074 — the api refuses to start with bad configuration (US4, FR-012–FR-014, SC-006), and a
// port already in use is a fatal, logged exit (spec edge case).
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { jsonLines, runEntry } from "./support/run-entry.js";

const SENTINEL = "S3CRET-SENTINEL";
const EX_CONFIG = 78;

// 004 T014: a valid configuration names an existing, writable upload area.
const uploadsDir = mkdtempSync(join(tmpdir(), "sta-api-config-uploads-"));
afterAll(() => rmSync(uploadsDir, { recursive: true, force: true }));

const badConfig = {
  DATABASE_URL: "",
  SCHEDULER_ENGINE: "kafka",
  PORT: "abc",
  REDIS_URL: `redis://u:${SENTINEL}@x`,
};

describe.each(["apps/api/src/main.ts", "apps/api/src/check-config.ts"])(
  "%s with bad configuration",
  (entry) => {
    it("exits 78 within 5 s, naming every bad variable and no secret value", async () => {
      const run = await runEntry(entry, badConfig);

      expect(run.code).toBe(EX_CONFIG);
      expect(run.durationMs).toBeLessThan(5000);

      for (const variable of ["DATABASE_URL", "SCHEDULER_ENGINE", "PORT"]) {
        expect(run.stderr).toContain(variable);
      }
      expect(run.stderr).not.toContain(SENTINEL);
      expect(run.stdout).not.toContain(SENTINEL);

      const [record] = jsonLines(run.stderr);
      expect(record).toMatchObject({ level: "fatal", event: "config.invalid", service: "api" });
      expect(run.stderr).toContain('Invalid configuration for service "api":');
    });

    it("starts nothing: no log record at all, so no app was created and no port was bound", async () => {
      const run = await runEntry(entry, badConfig);

      expect(run.code).toBe(EX_CONFIG);
      // main.ts logs app.starting after creating the app and before listen(); stdout stays empty.
      expect(run.stdout).toBe("");
    });
  },
);

// 004 T014 (research R13): the upload area is checked right after the configuration is loaded.
describe.each(["apps/api/src/main.ts", "apps/api/src/check-config.ts"])(
  "%s with a missing upload directory",
  (entry) => {
    it("exits 78 naming UPLOADS_DIR and the reason, never the path, starting nothing", async () => {
      const run = await runEntry(entry, {
        DATABASE_URL: "postgresql://app:app@127.0.0.1:1/app",
        SCHEDULER_ENGINE: "db",
        UPLOADS_DIR: join(uploadsDir, SENTINEL),
      });

      expect(run.code).toBe(EX_CONFIG);
      expect(run.stderr).toContain("UPLOADS_DIR: directory does not exist");
      expect(run.stderr).not.toContain(SENTINEL);
      expect(run.stdout).toBe("");
      expect(jsonLines(run.stderr)[0]).toMatchObject({
        level: "fatal",
        event: "config.invalid",
        service: "api",
      });
    });
  },
);

describe("apps/api/src/check-config.ts with valid configuration", () => {
  it("exits 0 without starting anything", async () => {
    const run = await runEntry("apps/api/src/check-config.ts", {
      DATABASE_URL: "postgresql://app:app@127.0.0.1:1/app",
      SCHEDULER_ENGINE: "db",
      UPLOADS_DIR: uploadsDir,
    });

    expect(run.stderr).toBe("");
    expect(run.code).toBe(0);
    expect(run.stdout).toBe("");
  });
});

describe("apps/api/src/main.ts when the port is already in use", () => {
  let blocker: Server | undefined;
  afterEach(async () => {
    await new Promise((resolve) => (blocker ? blocker.close(resolve) : resolve(undefined)));
    blocker = undefined;
  });

  // Spec edge case: "exits with a clear error instead of hanging". Promptness is measured from the
  // moment the api tries to listen (app.starting is logged right before listen()), not from spawn:
  // booting Nest from TypeScript source can take longer than 5 s on a loaded machine, and that is
  // not what this case is about.
  it("exits 1 within 5 s of trying to listen, with an app.listen_failed fatal record mentioning EADDRINUSE", async () => {
    // Bind like Nest does (all interfaces), so the api's listen() really collides.
    const server = createServer();
    blocker = server;
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;

    const run = await runEntry(
      "apps/api/src/main.ts",
      {
        PORT: String(port),
        // Valid but unreachable: the api never connects eagerly, so it boots without dependencies.
        DATABASE_URL: "postgresql://app:app@127.0.0.1:1/app",
        SCHEDULER_ENGINE: "db",
        UPLOADS_DIR: uploadsDir,
      },
      60_000,
    );

    expect(run.code).toBe(1);
    // Log records go to stdout (contracts/logging.md).
    const records = jsonLines(run.stdout);
    const starting = records.find((record) => record.event === "app.starting");
    expect(starting, "app.starting is logged right before listen()").toBeDefined();
    expect(run.exitedAt - Date.parse(String(starting?.time))).toBeLessThan(5000);
    expect(records.some((record) => record.event === "app.ready")).toBe(false);
    const failure = records.find((record) => record.event === "app.listen_failed");
    expect(failure).toMatchObject({ level: "fatal", service: "api" });
    expect(JSON.stringify(failure?.err)).toContain("EADDRINUSE");
  });
});
