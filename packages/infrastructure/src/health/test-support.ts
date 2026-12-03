// Helpers for the health-indicator integration tests (not part of the package's public API).
import { execFile } from "node:child_process";
import { createServer } from "node:net";
import { promisify } from "node:util";

const run = promisify(execFile);

/** A TCP port that is free right now, so a container can be published on a fixed host port. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port")),
      );
    });
  });
}

/** Stop/start the same container (keeps its fixed port mapping, unlike remove + recreate). */
export async function dockerStop(containerId: string): Promise<void> {
  await run("docker", ["stop", "--time", "1", containerId]);
}

export async function dockerStart(containerId: string): Promise<void> {
  await run("docker", ["start", containerId]);
}

/** Polls `probe` every `intervalMs` until it resolves; returns the elapsed milliseconds. */
export async function untilSucceeds(probe: () => Promise<unknown>, timeoutMs: number, intervalMs = 250) {
  const started = performance.now();
  for (;;) {
    try {
      await probe();
      return performance.now() - started;
    } catch (err) {
      if (performance.now() - started > timeoutMs) throw err;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
}

export const freshSignal = (): AbortSignal => new AbortController().signal;
