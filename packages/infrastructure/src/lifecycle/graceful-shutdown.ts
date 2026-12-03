import type { Clock, Logger } from "@sta/application";

export interface GracefulShutdownOptions {
  /** Stops intake, finishes in-flight work and closes connections. */
  readonly close: () => Promise<void>;
  readonly logger: Logger;
  readonly clock: Clock;
  /** Deadline for `close()`; past it the shutdown is forced (SHUTDOWN_GRACE_MS). */
  readonly graceMs: number;
  /** Ends the process; injected so tests never exit. */
  readonly exit: (code: number) => void;
  /** Called once when the grace period expires, e.g. to destroy remaining sockets. */
  readonly onForce?: () => void;
}

/** `shutdown(reason, exitCode = 0)`; idempotent — a second call while shutting down is ignored. */
export type Shutdown = (reason: string, exitCode?: number) => Promise<void>;

/**
 * One graceful shutdown sequence for api and worker (FR-031): log, close within the grace
 * period, log the outcome, exit 0 — or 1 if forced, if closing failed, or if the caller asks.
 */
export function createGracefulShutdown(options: GracefulShutdownOptions): Shutdown {
  const { close, logger, clock, graceMs, exit, onForce } = options;
  let inProgress = false;

  return async (reason, exitCode = 0) => {
    if (inProgress) {
      logger.warn("app.shutdown_ignored", { signal: reason });
      return;
    }
    inProgress = true;
    const startedAt = clock.now().getTime();
    logger.info("app.shutdown_started", { signal: reason });

    const timer = new AbortController();
    const closed = close().then(
      () => "closed" as const,
      (err: unknown) => {
        logger.error("app.shutdown_failed", { err });
        return "failed" as const;
      },
    );
    const deadline = clock.delay(graceMs, timer.signal).then(
      () => "timeout" as const,
      () => "cancelled" as const,
    );
    const outcome = await Promise.race([closed, deadline]);
    timer.abort();

    const forced = outcome === "timeout";
    if (forced) onForce?.();
    logger.info("app.shutdown_completed", { durationMs: clock.now().getTime() - startedAt, forced });
    exit(forced || outcome === "failed" ? 1 : exitCode);
  };
}
