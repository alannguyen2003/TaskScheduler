// e2e support for dependency outages (003 T087): containers on fixed host ports that can be
// stopped and started again in place.
import { execFile } from "node:child_process";
import { createServer } from "node:net";
import { promisify } from "node:util";

const run = promisify(execFile);

/** A TCP port that is free right now. */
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

/** Stops the container, keeping it (and its port mapping) for `dockerStart`. */
export async function dockerStop(containerId: string): Promise<void> {
  await run("docker", ["stop", "--time", "1", containerId]);
}

export async function dockerStart(containerId: string): Promise<void> {
  await run("docker", ["start", containerId]);
}
