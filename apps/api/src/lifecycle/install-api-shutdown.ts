import type { Server } from "node:http";
import type { INestApplication } from "@nestjs/common";
import type { Clock, Logger } from "@sta/application";
import { createGracefulShutdown, type Shutdown } from "@sta/infrastructure";

export interface ApiShutdownDeps {
  readonly logger: Logger;
  readonly clock: Clock;
  readonly graceMs: number;
  readonly exit: (code: number) => void;
  /** `process` in production; an EventEmitter in tests (analysis L4). */
  readonly processLike: { on(event: "SIGTERM" | "SIGINT", listener: () => void): unknown };
}

/**
 * The single seam main.ts and the shutdown e2e share (FR-031): stop accepting connections,
 * let in-flight requests finish, close Nest (and with it every client), within the grace period.
 */
export function installApiShutdown(app: INestApplication, deps: ApiShutdownDeps): { shutdown: Shutdown } {
  const server = app.getHttpServer() as Server;

  const shutdown = createGracefulShutdown({
    logger: deps.logger,
    clock: deps.clock,
    graceMs: deps.graceMs,
    exit: deps.exit,
    close: async () => {
      // Stop accepting; idle keep-alive sockets close now, busy ones once their response is sent.
      const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeIdleConnections();
      await stopped;
      await app.close();
    },
    onForce: () => server.closeAllConnections(),
  });

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    deps.processLike.on(signal, () => void shutdown(signal));
  }
  return { shutdown };
}
