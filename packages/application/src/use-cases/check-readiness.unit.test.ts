import { describe, expect, it } from "vitest";
import { FakeClock, InMemoryLogger, StubHealthIndicator } from "../testing/index.js";
import { CheckReadiness } from "./check-readiness.js";

const TIMEOUT_MS = 2000;

function setup(
  database: StubHealthIndicator,
  engine: StubHealthIndicator,
  engineName: "bullmq" | "db" = "bullmq",
) {
  const clock = new FakeClock();
  const logger = new InMemoryLogger();
  const useCase = new CheckReadiness([database, engine], clock, logger, {
    timeoutMs: TIMEOUT_MS,
    engine: engineName,
  });
  return { clock, logger, useCase };
}

describe("CheckReadiness", () => {
  it("is ready when every indicator resolves", async () => {
    const { useCase } = setup(
      new StubHealthIndicator("database", "up"),
      new StubHealthIndicator("engine", "up"),
    );

    await expect(useCase.execute()).resolves.toEqual({
      ready: true,
      checks: { database: "ok", engine: "ok" },
      engine: "bullmq",
    });
  });

  it("marks a rejecting indicator down and logs readiness.check_failed with reason error", async () => {
    const { useCase, logger } = setup(
      new StubHealthIndicator("database", "down"),
      new StubHealthIndicator("engine", "up"),
      "db",
    );

    await expect(useCase.execute()).resolves.toEqual({
      ready: false,
      checks: { database: "down", engine: "ok" },
      engine: "db",
    });
    const [failed] = logger.byEvent("readiness.check_failed");
    expect(failed?.level).toBe("warn");
    expect(failed?.fields).toMatchObject({ check: "database", reason: "error" });
    expect(failed?.fields.err).toBeInstanceOf(Error);
  });

  it("marks an indicator down after timeoutMs, aborting its signal, and logs reason timeout", async () => {
    const hanging = new StubHealthIndicator("engine", "hang");
    const { useCase, clock, logger } = setup(new StubHealthIndicator("database", "up"), hanging);

    const pending = useCase.execute();
    await clock.advance(TIMEOUT_MS - 1);
    expect(hanging.lastSignal?.aborted).toBe(false);
    await clock.advance(1);

    await expect(pending).resolves.toEqual({
      ready: false,
      checks: { database: "ok", engine: "down" },
      engine: "bullmq",
    });
    expect(hanging.lastSignal?.aborted).toBe(true);
    expect(logger.byEvent("readiness.check_failed")[0]?.fields).toMatchObject({
      check: "engine",
      reason: "timeout",
    });
  });

  it("starts every indicator before any settles (checks run in parallel)", async () => {
    const database = new StubHealthIndicator("database", "hang");
    const engine = new StubHealthIndicator("engine", "hang");
    const { useCase, clock } = setup(database, engine);

    const pending = useCase.execute();
    expect([database.calls, engine.calls]).toEqual([1, 1]);

    await clock.advance(TIMEOUT_MS);
    await pending;
  });

  it("does not depend on indicator order", async () => {
    const clock = new FakeClock();
    const useCase = new CheckReadiness(
      [new StubHealthIndicator("engine", "down"), new StubHealthIndicator("database", "up")],
      clock,
      new InMemoryLogger(),
      { timeoutMs: TIMEOUT_MS, engine: "db" },
    );

    await expect(useCase.execute()).resolves.toMatchObject({ checks: { database: "ok", engine: "down" } });
  });

  it("leaves no timer pending after a fast check", async () => {
    const { useCase, clock } = setup(
      new StubHealthIndicator("database", "up"),
      new StubHealthIndicator("engine", "up"),
    );

    await useCase.execute();

    expect(clock.pendingTimers()).toBe(0);
  });
});
