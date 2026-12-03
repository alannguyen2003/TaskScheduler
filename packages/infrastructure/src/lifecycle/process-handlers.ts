import type { Logger } from "@sta/application";
import type { Shutdown } from "./graceful-shutdown.js";

type FatalEvent = "unhandledRejection" | "uncaughtException";

export interface ProcessHandlerOptions {
  /** `process` in production; an EventEmitter in tests. */
  readonly processLike: { on(event: FatalEvent, listener: (error: unknown) => void): unknown };
  readonly logger: Logger;
  /** The app's graceful shutdown; called with exit code 1. */
  readonly shutdown: Shutdown;
}

/**
 * Last-resort safety net (research R7): an error that escaped every handler is logged as fatal,
 * then the service shuts down gracefully and exits 1, so the orchestrator restarts it in a known
 * state. Request-scoped errors never get here; the HTTP filter catches them.
 */
export function installProcessHandlers({ processLike, logger, shutdown }: ProcessHandlerOptions): void {
  processLike.on("unhandledRejection", (reason) => {
    logger.fatal("process.unhandled_rejection", { err: reason });
    void shutdown("unhandledRejection", 1);
  });
  processLike.on("uncaughtException", (error) => {
    logger.fatal("process.uncaught_exception", { err: error });
    void shutdown("uncaughtException", 1);
  });
}
