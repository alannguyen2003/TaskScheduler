// T031 — FR-003: the migration pipeline applies cleanly to an empty database, and seeding is
// idempotent. Runs the real Prisma CLI and seed script against a throwaway Postgres.
// 002 T027 — 0001_schedules applies on an empty database and on top of 0000_baseline, and its
// CHECK and UNIQUE constraints reject violating rows (data-model §3).
// 003 T030 — 0002_execution: scheduler_jobs, its checks, and the partial unique indexes on task_runs.
// 004 T061 — 0003_task_handlers: uploaded_files and imported_records, their checks, the unique
// row key and the foreign key to task_runs.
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
const ALL_MIGRATIONS = ["0000_baseline", "0001_schedules", "0002_execution", "0003_task_handlers"];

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

  describe("0002_execution constraints", () => {
    const scheduleId = "0193a3f2-0000-7000-8000-00000000f001";
    let n = 0;
    const id = () => {
      n += 1;
      return `0193a3f2-0000-7000-8000-f100${n.toString(16).padStart(8, "0")}`;
    };
    const hour = (h: number) => `'2026-12-05T${String(h).padStart(2, "0")}:00:00Z'`;

    const runSql = (status: string, at: string) => {
      const open = status === "pending" || status === "retrying";
      return `INSERT INTO task_runs (id, schedule_id, scheduled_at, next_attempt_at, status, attempt_count, version, created_at, updated_at)
        VALUES ('${id()}', '${scheduleId}', ${at}, ${open ? at : "NULL"}, '${status}', 1, 0, now(), now())`;
    };

    const jobSql = (overrides: Record<string, string> = {}) => {
      const columns: Record<string, string> = {
        id: `'${id()}'`,
        run_id: "'run-1'",
        attempt_no: "1",
        due_at: "now()",
        correlation_id: "'corr'",
        locked_by: "NULL",
        locked_until: "NULL",
        created_at: "now()",
        updated_at: "now()",
        ...overrides,
      };
      return `INSERT INTO scheduler_jobs (${Object.keys(columns).join(", ")}) VALUES (${Object.values(columns).join(", ")})`;
    };

    async function query(sql: string): Promise<void> {
      await withClient(databaseUrl, async (client) => {
        await client.query(sql);
      });
    }

    async function expectRejected(sql: string, code: "23505" | "23514"): Promise<void> {
      await withClient(databaseUrl, async (client) => {
        await expect(client.query(sql)).rejects.toMatchObject({ code });
      });
    }

    beforeAll(async () => {
      await query(
        `INSERT INTO schedules (id, type, payload, schedule_at, status, max_attempts, timeout_ms, origin_correlation_id, version, created_at, updated_at)
         VALUES ('${scheduleId}', 'EMAIL', '{}', '2026-12-05T01:00:00Z', 'active', 3, 15000, 'corr', 0, now(), now())`,
      );
      await query(jobSql());
    });

    it("creates scheduler_jobs with its columns and nullability", async () => {
      const columns = await withClient(databaseUrl, async (client) => {
        const result = await client.query<{ column_name: string; is_nullable: string }>(
          "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = 'scheduler_jobs' ORDER BY column_name",
        );
        return Object.fromEntries(result.rows.map((row) => [row.column_name, row.is_nullable]));
      });

      expect(columns).toEqual({
        attempt_no: "NO",
        correlation_id: "NO",
        created_at: "NO",
        due_at: "NO",
        id: "NO",
        locked_by: "YES",
        locked_until: "YES",
        run_id: "NO",
        updated_at: "NO",
      });
    });

    it("rejects a second job for the same run and attempt, but not the next attempt", async () => {
      await expectRejected(jobSql(), "23505");
      await query(jobSql({ attempt_no: "2" }));
    });

    it.each([
      ["attempt_no 0", { run_id: "'run-2'", attempt_no: "0" }],
      ["an owner without a lease end", { run_id: "'run-3'", locked_by: "'w1'" }],
      ["a lease end without an owner", { run_id: "'run-4'", locked_until: "now()" }],
    ])("rejects a job with %s", async (_name, overrides) => {
      await expectRejected(jobSql(overrides), "23514");
    });

    it("rejects a second running run for one schedule", async () => {
      await query(runSql("running", hour(1)));
      await expectRejected(runSql("running", hour(2)), "23505");
    });

    it("rejects a second pending run for one schedule", async () => {
      await query(runSql("pending", hour(3)));
      await expectRejected(runSql("pending", hour(4)), "23505");
    });

    it("does not limit retrying or finished runs", async () => {
      await query(runSql("retrying", hour(5)));
      await query(runSql("retrying", hour(6)));
      await query(runSql("success", hour(7)));
      await query(runSql("success", hour(8)));
    });
  });

  describe("0003_task_handlers constraints", () => {
    const scheduleId = "0193a3f2-0000-7000-8000-00000000f003";
    const runId = "0193a3f2-0000-7000-8000-00000000f0a1";
    const ref = (hex: string) => `upl_${hex.repeat(32 / hex.length)}`;

    const fileSql = (overrides: Record<string, string> = {}) => {
      const columns: Record<string, string> = {
        id: `'${ref("0a")}'`,
        original_name: "'customers.csv'",
        size_bytes: "10",
        mime_type: "'text/csv'",
        sha256: `'${"e".repeat(64)}'`,
        created_at: "now()",
        ...overrides,
      };
      return `INSERT INTO uploaded_files (${Object.keys(columns).join(", ")}) VALUES (${Object.values(columns).join(", ")})`;
    };

    const rowSql = (overrides: Record<string, string> = {}) => {
      const columns: Record<string, string> = {
        run_id: `'${runId}'`,
        attempt_no: "1",
        source_file: "'customers.csv'",
        row_number: "1",
        dataset: "NULL",
        data: `'{"name":"A"}'`,
        ...overrides,
      };
      return `INSERT INTO imported_records (${Object.keys(columns).join(", ")}) VALUES (${Object.values(columns).join(", ")})`;
    };

    async function query(sql: string): Promise<void> {
      await withClient(databaseUrl, async (client) => {
        await client.query(sql);
      });
    }

    async function expectRejected(sql: string, code: "23503" | "23505" | "23514"): Promise<void> {
      await withClient(databaseUrl, async (client) => {
        await expect(client.query(sql)).rejects.toMatchObject({ code });
      });
    }

    async function columnsOf(table: string): Promise<Record<string, string>> {
      return withClient(databaseUrl, async (client) => {
        const result = await client.query<{ column_name: string; data_type: string; is_nullable: string }>(
          "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = $1 ORDER BY column_name",
          [table],
        );
        return Object.fromEntries(
          result.rows.map((row) => [
            row.column_name,
            `${row.data_type}${row.is_nullable === "YES" ? " null" : ""}`,
          ]),
        );
      });
    }

    beforeAll(async () => {
      await query(
        `INSERT INTO schedules (id, type, payload, schedule_at, status, max_attempts, timeout_ms, origin_correlation_id, version, created_at, updated_at)
         VALUES ('${scheduleId}', 'FILE_IMPORT', '{}', '2026-12-05T01:00:00Z', 'active', 3, 60000, 'corr', 0, now(), now())`,
      );
      await query(
        `INSERT INTO task_runs (id, schedule_id, scheduled_at, next_attempt_at, status, attempt_count, version, created_at, updated_at)
         VALUES ('${runId}', '${scheduleId}', '2026-12-05T01:00:00Z', NULL, 'success', 1, 0, now(), now())`,
      );
    });

    it("creates uploaded_files and imported_records with their columns", async () => {
      expect(await columnsOf("uploaded_files")).toEqual({
        created_at: "timestamp with time zone",
        id: "text",
        mime_type: "text",
        original_name: "text",
        sha256: "character",
        size_bytes: "integer",
      });
      expect(await columnsOf("imported_records")).toEqual({
        attempt_no: "integer",
        data: "jsonb",
        dataset: "text null",
        id: "bigint",
        row_number: "integer",
        run_id: "uuid",
        source_file: "text",
      });
    });

    it("gives imported_records a bigint identity id", async () => {
      const identity = await withClient(databaseUrl, async (client) => {
        const result = await client.query<{ is_identity: string }>(
          "SELECT is_identity FROM information_schema.columns WHERE table_name = 'imported_records' AND column_name = 'id'",
        );
        return result.rows[0]?.is_identity;
      });
      expect(identity).toBe("YES");
    });

    it("accepts a valid file, rejects a second one with the same reference", async () => {
      await query(fileSql());
      await expectRejected(fileSql(), "23505");
    });

    it.each([
      ["an id that is not a file reference", { id: "'customers.csv'" }],
      ["an id with uppercase hex", { id: `'upl_${"A".repeat(32)}'` }],
      ["a negative size", { id: `'${ref("0b")}'`, size_bytes: "-1" }],
    ])("rejects a file with %s", async (_name, overrides) => {
      await expectRejected(fileSql(overrides), "23514");
    });

    it("accepts rows, rejects a second copy of the same (run, source, row) but not another source", async () => {
      await query(rowSql());
      await query(rowSql({ row_number: "2" }));
      await query(rowSql({ source_file: "'orders.json'" }));
      await expectRejected(rowSql({ attempt_no: "2" }), "23505");
    });

    it.each([
      ["row_number 0", { row_number: "0" }],
      ["attempt_no 0", { row_number: "9", attempt_no: "0" }],
    ])("rejects a row with %s", async (_name, overrides) => {
      await expectRejected(rowSql(overrides), "23514");
    });

    it("rejects a row for an unknown run, and deleting a run that has rows", async () => {
      await expectRejected(rowSql({ run_id: "'0193a3f2-0000-7000-8000-00000000dead'" }), "23503");
      await expectRejected(`DELETE FROM task_runs WHERE id = '${runId}'`, "23503");
    });
  });
});
