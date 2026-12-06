// Runs a service entry point as a real child process, the way `pnpm dev` does (TypeScript source
// through @swc-node/register), with a fully controlled environment. Used by the fail-fast tests.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

/** Every variable a service schema reads; removed from the inherited environment first. */
const CONFIG_VARIABLES = [
  "NODE_ENV",
  "LOG_LEVEL",
  "LOG_PRETTY",
  "DATABASE_URL",
  "SCHEDULER_ENGINE",
  "REDIS_URL",
  "READINESS_CHECK_TIMEOUT_MS",
  "SHUTDOWN_GRACE_MS",
  "PORT",
  "HTTP_BODY_LIMIT_KB",
  "WORKER_HEARTBEAT_FILE",
  // 003 worker settings
  "WORKER_CONCURRENCY",
  "RETRY_BASE_DELAY_MS",
  "RETRY_MAX_DELAY_MS",
  "STALL_GRACE_MS",
  "RESYNC_INTERVAL_MS",
  "MISFIRE_POLICY",
  "MISFIRE_THRESHOLD_MS",
  "DB_POLL_INTERVAL_MS",
  "DB_LEASE_MS",
  // 004 task handler settings
  "FILES_BASE_DIR",
  "UPLOADS_DIR",
  "MAX_UPLOAD_MB",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_FROM",
];

export interface EntryRun {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  /** Wall-clock time (epoch ms) at which the process exited. */
  readonly exitedAt: number;
}

/**
 * Starts `entry` (repository-relative, e.g. `apps/api/src/main.ts`) from its app directory, as
 * `pnpm dev` does (@swc-node/register reads that directory's tsconfig.json), and waits for it to
 * exit, killing it after `killAfterMs`.
 */
export function runEntry(
  entry: string,
  env: Record<string, string>,
  killAfterMs = 15_000,
): Promise<EntryRun> {
  const match = /^(apps\/[^/]+)\/(.+)$/.exec(entry);
  if (!match?.[1] || !match[2]) throw new Error(`not an app entry point: ${entry}`);
  const [, appDir, script] = match;

  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const name of CONFIG_VARIABLES) delete childEnv[name];
  Object.assign(childEnv, env);

  const startedAt = Date.now();
  const child = spawn(
    process.execPath,
    ["--import", "@swc-node/register/esm-register", "--conditions=@sta/source", script],
    { cwd: path.join(repoRoot, appDir), env: childEnv, stdio: ["ignore", "pipe", "pipe"] },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const killer = setTimeout(() => child.kill(), killAfterMs);

  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(killer);
      const exitedAt = Date.now();
      resolve({ code, stdout, stderr, durationMs: exitedAt - startedAt, exitedAt });
    });
  });
}

/** Parses the JSON-object lines of a stream, skipping anything else. */
export function jsonLines(output: string): Record<string, unknown>[] {
  return output
    .split(/\r?\n/)
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
