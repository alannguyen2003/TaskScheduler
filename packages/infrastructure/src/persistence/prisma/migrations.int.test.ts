// T031 — FR-003: the migration pipeline applies cleanly to an empty database, and seeding is
// idempotent. Runs the real Prisma CLI and seed script against a throwaway Postgres.
// 002 T027 — 0001_schedules applies on an empty database and on top of 0000_baseline, and its
// CHECK and UNIQUE constraints reject violating rows (data-model §3).
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const run = promisify(execFile);
const packageDir = fileURLToPath(new URL("../../../", import.meta.url));
const isWindows = process.platform === "win32";
const ALL_MIGRATIONS = ["0000_baseline", "0001_schedules"];

async function pnpm(args: readonly string[], databaseUrl: string) {
  return run(isWindows ? "pnpm.cmd" : "pnpm", [...args], {
    cwd: packageDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    shell: isWindows,
  });
}

const script = (name: string, databaseUrl: string) => pnpm(["run", "--silent", name], databaseUrl);

async function withClient<T>(databaseUrl: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function appliedMigrations(databaseUrl: string): Promise<string[]> {
  return withClient(databaseUrl, async (client) => {
    const result = await client.query<{ migration_name: string }>(
      "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name",
    );
    return result.rows.map((row) => row.migration_name);
  });
}

/** A database next to the container's default one. */
async function createDatabase(defaultUrl: string, name: string): Promise<string> {
  await withClient(defaultUrl, (client) => client.query(`CREATE DATABASE ${name}`));
  const url = new URL(defaultUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

/**
 * Deploys only `0000_baseline`, through a temporary Prisma config whose migrations folder holds
 * nothing else: the state of a database that ran feature 001 before 002 existed. The folder lives
 * inside the package so the config can resolve `prisma/config`; `.tmp` is git-ignored.
 */
async function deployBaselineOnly(databaseUrl: string): Promise<void> {
  const dir = join(packageDir, ".tmp", `baseline-only-${process.pid}`);
  const migrations = join(dir, "migrations");
  mkdirSync(migrations, { recursive: true });
  try {
    cpSync(join(packageDir, "prisma/migrations/0000_baseline"), join(migrations, "0000_baseline"), {
      recursive: true,
    });
    cpSync(
      join(packageDir, "prisma/migrations/migration_lock.toml"),
      join(migrations, "migration_lock.toml"),
    );
    const config = join(dir, "prisma.config.ts");
    writeFileSync(
      config,
      [
        'import { defineConfig } from "prisma/config";',
        "export default defineConfig({",
        `  schema: ${JSON.stringify(join(packageDir, "prisma/schema.prisma"))},`,
        `  migrations: { path: ${JSON.stringify(migrations)} },`,
        "  datasource: { url: process.env.DATABASE_URL ?? '' },",
        "});",
        "",
      ].join("\n"),
    );
    await pnpm(["exec", "prisma", "migrate", "deploy", "--config", config], databaseUrl);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("Prisma migrations and seed (integration)", () => {
  let container: StartedPostgreSqlContainer;
  let databaseUrl: string;

  beforeAll(async () => {
    container = await new PostgreSqlContainer("postgres:17-alpine").start();
    databaseUrl = container.getConnectionUri();
  });

  afterAll(async () => {
    await container?.stop();
  });

  it("applies every migration to an empty database, and a second deploy is a no-op", async () => {
    await script("db:migrate", databaseUrl);
    expect(await appliedMigrations(databaseUrl)).toEqual(ALL_MIGRATIONS);

    await script("db:migrate", databaseUrl);
    expect(await appliedMigrations(databaseUrl)).toEqual(ALL_MIGRATIONS);
  });

  it("applies 0001_schedules on top of a database that only has the baseline", async () => {
    const onBaseline = await createDatabase(databaseUrl, "on_baseline");
    await deployBaselineOnly(onBaseline);
    expect(await appliedMigrations(onBaseline)).toEqual(["0000_baseline"]);

    await script("db:migrate", onBaseline);
    expect(await appliedMigrations(onBaseline)).toEqual(ALL_MIGRATIONS);
  });

  it("seeds successfully, twice in a row", async () => {
    const first = await script("db:seed", databaseUrl);
    const second = await script("db:seed", databaseUrl);

    expect(first.stdout).toContain("seed.nothing_to_seed");
    expect(second.stdout).toContain("seed.nothing_to_seed");
  });

  describe("0001_schedules constraints", () => {
    const scheduleId = "0193a3f2-0000-7000-8000-00000000a001";
    const runId = "0193a3f2-0000-7000-8000-00000000b001";

    /** A valid row, with `overrides` applied as raw SQL expressions. */
    const scheduleSql = (id: string, overrides: Record<string, string> = {}) => {
      const columns: Record<string, string> = {
        id: `'${id}'`,
        type: "'EMAIL'",
        payload: `'{"to":["a@example.test"]}'`,
        schedule_at: "'2026-12-05T01:00:00Z'",
        cron_expr: "NULL",
        timezone: "NULL",
        status: "'active'",
        max_attempts: "3",
        timeout_ms: "15000",
        idempotency_key: "NULL",
        request_fingerprint: "NULL",
        source: "NULL",
        origin_correlation_id: "'corr'",
        version: "0",
        created_at: "now()",
        updated_at: "now()",
        ...overrides,
      };
      return `INSERT INTO schedules (${Object.keys(columns).join(", ")}) VALUES (${Object.values(columns).join(", ")})`;
    };

    const runSql = (id: string, overrides: Record<string, string> = {}) => {
      const columns: Record<string, string> = {
        id: `'${id}'`,
        schedule_id: `'${scheduleId}'`,
        scheduled_at: "'2026-12-05T01:00:00Z'",
        next_attempt_at: "'2026-12-05T01:00:00Z'",
        status: "'pending'",
        attempt_count: "0",
        cancel_reason: "NULL",
        version: "0",
        created_at: "now()",
        updated_at: "now()",
        ...overrides,
      };
      return `INSERT INTO task_runs (${Object.keys(columns).join(", ")}) VALUES (${Object.values(columns).join(", ")})`;
    };

    let n = 0;
    const freshId = (prefix: string) => {
      n += 1;
      return `0193a3f2-0000-7000-8000-${prefix}${n.toString(16).padStart(8, "0")}`;
    };

    async function expectRejected(sql: string, code: "23505" | "23514"): Promise<void> {
      await withClient(databaseUrl, async (client) => {
        await expect(client.query(sql)).rejects.toMatchObject({ code });
      });
    }

    beforeAll(async () => {
      await withClient(databaseUrl, async (client) => {
        await client.query(
          scheduleSql(scheduleId, { idempotency_key: "'k-1'", request_fingerprint: `'${"a".repeat(64)}'` }),
        );
        await client.query(runSql(runId));
        await client.query(
          `INSERT INTO run_attempts (id, run_id, attempt_no, correlation_id, due_at, started_at, outcome)
           VALUES ('${freshId("c000")}', '${runId}', 1, 'corr', now(), now(), 'running')`,
        );
      });
    });

    it.each([
      ["both timings", { cron_expr: "'0 8 * * *'", timezone: "'UTC'" }],
      ["no timing", { schedule_at: "NULL" }],
      ["a timezone without cron", { timezone: "'UTC'" }],
      ["cron without a timezone", { schedule_at: "NULL", cron_expr: "'0 8 * * *'" }],
      ["a key without a fingerprint", { idempotency_key: "'k-x'" }],
      ["a fingerprint without a key", { request_fingerprint: `'${"b".repeat(64)}'` }],
      ["max_attempts 0", { max_attempts: "0" }],
      ["max_attempts 11", { max_attempts: "11" }],
      ["timeout_ms 999", { timeout_ms: "999" }],
      ["timeout_ms 300001", { timeout_ms: "300001" }],
    ])("rejects a schedule with %s", async (_name, overrides) => {
      await expectRejected(scheduleSql(freshId("d000"), overrides), "23514");
    });

    it("accepts a valid cron schedule", async () => {
      await withClient(databaseUrl, (client) =>
        client.query(
          scheduleSql(freshId("d000"), { schedule_at: "NULL", cron_expr: "'0 8 * * *'", timezone: "'UTC'" }),
        ),
      );
    });

    it("rejects a second schedule with the same idempotency key", async () => {
      await expectRejected(
        scheduleSql(freshId("d000"), {
          idempotency_key: "'k-1'",
          request_fingerprint: `'${"c".repeat(64)}'`,
        }),
        "23505",
      );
    });

    it("rejects a cancel reason that does not match the run status", async () => {
      await expectRejected(
        runSql(freshId("e000"), { scheduled_at: "'2026-12-06T01:00:00Z'", status: "'cancelled'" }),
        "23514",
      );
      await expectRejected(
        runSql(freshId("e000"), { scheduled_at: "'2026-12-07T01:00:00Z'", cancel_reason: "'PAUSED'" }),
        "23514",
      );
    });

    it("rejects a second run of the same schedule at the same planned time", async () => {
      await expectRejected(runSql(freshId("e000")), "23505");
    });

    it("rejects a second attempt with the same number", async () => {
      await expectRejected(
        `INSERT INTO run_attempts (id, run_id, attempt_no, correlation_id, due_at, started_at, outcome)
         VALUES ('${freshId("c000")}', '${runId}', 1, 'corr', now(), now(), 'running')`,
        "23505",
      );
    });
  });
});
