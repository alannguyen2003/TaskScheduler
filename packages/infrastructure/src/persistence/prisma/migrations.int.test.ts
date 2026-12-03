// T031 — FR-003: the migration pipeline applies cleanly to an empty database, and seeding is
// idempotent. Runs the real Prisma CLI and seed script against a throwaway Postgres.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const run = promisify(execFile);
const packageDir = fileURLToPath(new URL("../../../", import.meta.url));
const isWindows = process.platform === "win32";

async function pnpm(script: string, databaseUrl: string) {
  return run(isWindows ? "pnpm.cmd" : "pnpm", ["run", "--silent", script], {
    cwd: packageDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    shell: isWindows,
  });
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

  async function appliedMigrations(): Promise<string[]> {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      const result = await client.query<{ migration_name: string }>(
        "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name",
      );
      return result.rows.map((row) => row.migration_name);
    } finally {
      await client.end();
    }
  }

  it("applies the baseline to an empty database, and a second deploy is a no-op", async () => {
    await pnpm("db:migrate", databaseUrl);
    expect(await appliedMigrations()).toEqual(["0000_baseline"]);

    await pnpm("db:migrate", databaseUrl);
    expect(await appliedMigrations()).toEqual(["0000_baseline"]);
  });

  it("seeds successfully, twice in a row", async () => {
    const first = await pnpm("db:seed", databaseUrl);
    const second = await pnpm("db:seed", databaseUrl);

    expect(first.stdout).toContain("seed.nothing_to_seed");
    expect(second.stdout).toContain("seed.nothing_to_seed");
  });
});
