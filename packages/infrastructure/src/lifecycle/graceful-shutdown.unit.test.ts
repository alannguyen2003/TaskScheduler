import { FakeClock, InMemoryLogger } from "@sta/application/testing";
import { describe, expect, it, vi } from "vitest";
import { createGracefulShutdown } from "./graceful-shutdown.js";

function setup(close: () => Promise<void>, graceMs = 10_000) {
  const clock = new FakeClock();
  const logger = new InMemoryLogger();
  const exit = vi.fn<(code: number) => void>();
  const onForce = vi.fn<() => void>();
  const shutdown = createGracefulShutdown({ close, logger, clock, graceMs, exit, onForce });
  return { clock, logger, exit, onForce, shutdown };
}

describe("createGracefulShutdown (FR-031)", () => {
  it("logs start and completion, awaits close() and exits 0", async () => {
    const close = vi.fn(() => Promise.resolve());
    const { shutdown, logger, exit } = setup(close);

    await shutdown("SIGTERM");

    expect(close).toHaveBeenCalledOnce();
    expect(logger.byEvent("app.shutdown_started")[0]?.fields).toMatchObject({ signal: "SIGTERM" });
    expect(logger.byEvent("app.shutdown_completed")[0]?.fields).toMatchObject({ forced: false });
    expect(typeof logger.byEvent("app.shutdown_completed")[0]?.fields.durationMs).toBe("number");
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("ignores a second signal while shutting down", async () => {
    let finish = (): void => undefined;
    const close = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { shutdown, logger, exit } = setup(close);

    const first = shutdown("SIGTERM");
    await shutdown("SIGINT");
    finish();
    await first;

    expect(close).toHaveBeenCalledOnce();
    expect(logger.byEvent("app.shutdown_ignored")[0]?.fields).toMatchObject({ signal: "SIGINT" });
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("forces exit 1 when close() exceeds the grace period", async () => {
    const { shutdown, clock, logger, exit, onForce } = setup(
      () => new Promise<void>(() => undefined),
      10_000,
    );

    const pending = shutdown("SIGTERM");
    await clock.advance(10_000);
    await pending;

    expect(onForce).toHaveBeenCalledOnce();
    expect(logger.byEvent("app.shutdown_completed")[0]?.fields).toMatchObject({ forced: true });
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("logs and exits 1 when close() throws", async () => {
    const { shutdown, logger, exit } = setup(() => Promise.reject(new Error("close failed")));

    await shutdown("SIGTERM");

    expect(logger.byEvent("app.shutdown_failed")[0]?.fields.err).toBeInstanceOf(Error);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("uses the given exit code after a clean close (fatal-error path)", async () => {
    const { shutdown, exit } = setup(() => Promise.resolve());

    await shutdown("uncaughtException", 1);

    expect(exit).toHaveBeenCalledWith(1);
  });
});
