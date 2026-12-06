// e2e support for the schedule endpoints (002 T038): a throwaway PostgreSQL with every migration
// applied through the real Prisma CLI, a client for seeding and inspecting, and a way to empty the
// schedule tables between tests. Pass `databaseUrl` to `createTestApp({ config: { databaseUrl } })`.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createPrismaClient, type PrismaClient } from "@sta/infrastructure";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";

const run = promisify(execFile);
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const isWindows = process.platform === "win32";

export interface E2eDatabase {
  readonly databaseUrl: string;
  /** For seeding and assertions only; the app under test has its own client. */
  readonly prisma: PrismaClient;
  /** Deletes every schedule, run and attempt. */
  readonly truncateSchedules: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly container: StartedPostgreSqlContainer;
}

export interface E2eDatabaseOptions {
  /** Publish on this host port, so the container keeps its address across `docker stop/start`. */
  readonly hostPort?: number;
}

export async function startE2eDatabase(options: E2eDatabaseOptions = {}): Promise<E2eDatabase> {
  const image = new PostgreSqlContainer("postgres:17-alpine");
  const container: StartedPostgreSqlContainer = await (
    options.hostPort ? image.withExposedPorts({ container: 5432, host: options.hostPort }) : image
  ).start();
  const databaseUrl = container.getConnectionUri();
  await run(
    isWindows ? "pnpm.cmd" : "pnpm",
    ["--filter", "@sta/infrastructure", "run", "--silent", "db:migrate"],
    {
      cwd: repoRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      shell: isWindows,
    },
  );
  const prisma = createPrismaClient({ databaseUrl, connectionTimeoutMs: 5000 });
  return {
    databaseUrl,
    prisma,
    container,
    truncateSchedules: async () => {
      await prisma.$executeRawUnsafe(
        "TRUNCATE imported_records, uploaded_files, run_attempts, task_runs, schedules",
      );
    },
    stop: async () => {
      await prisma.$disconnect();
      await container.stop();
    },
  };
}
