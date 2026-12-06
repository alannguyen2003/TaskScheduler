// Helpers for the Prisma integration tests (not part of the package's public API): a throwaway
// PostgreSQL with every migration applied, and a way to empty the schedule tables between tests.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { createPrismaClient, type PrismaClient } from "./prisma-client.factory.js";

const run = promisify(execFile);
const packageDir = fileURLToPath(new URL("../../../", import.meta.url));
const isWindows = process.platform === "win32";

export interface TestDatabase {
  readonly databaseUrl: string;
  readonly prisma: PrismaClient;
  /** Deletes every schedule, run, attempt and scheduler job. */
  readonly truncate: () => Promise<void>;
  readonly stop: () => Promise<void>;
}

/** Applies the real migrations with the Prisma CLI, as `pnpm db:migrate` does. */
export async function migrate(databaseUrl: string): Promise<void> {
  await run(isWindows ? "pnpm.cmd" : "pnpm", ["run", "--silent", "db:migrate"], {
    cwd: packageDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    shell: isWindows,
  });
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer("postgres:17-alpine").start();
  const databaseUrl = container.getConnectionUri();
  await migrate(databaseUrl);
  const prisma = createPrismaClient({ databaseUrl, connectionTimeoutMs: 5000 });
  return {
    databaseUrl,
    prisma,
    truncate: async () => {
      await prisma.$executeRawUnsafe(
        "TRUNCATE imported_records, uploaded_files, scheduler_jobs, run_attempts, task_runs, schedules",
      );
    },
    stop: async () => {
      await prisma.$disconnect();
      await container.stop();
    },
  };
}
