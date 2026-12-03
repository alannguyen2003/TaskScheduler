// Container health check for the worker (research R10): exit 0 if the heartbeat file is fresh.
// A standalone entry point, so it may read process.env and the clock (FR-015).
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const HEARTBEAT_MAX_AGE_MS = 20_000;

/** True when `contents` is an epoch-ms timestamp no older than `maxAgeMs` at `nowMs`. */
export function isHeartbeatFresh(
  contents: string | undefined,
  nowMs: number,
  maxAgeMs: number = HEARTBEAT_MAX_AGE_MS,
): boolean {
  if (contents === undefined || contents.trim() === "") return false;
  const beat = Number(contents);
  return Number.isFinite(beat) && nowMs - beat <= maxAgeMs;
}

function readHeartbeat(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const file = process.env.WORKER_HEARTBEAT_FILE?.trim() || join(tmpdir(), "sta-worker.heartbeat");
  process.exit(isHeartbeatFresh(readHeartbeat(file), Date.now()) ? 0 : 1);
}
