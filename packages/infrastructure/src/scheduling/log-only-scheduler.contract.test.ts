// 002 T033 — LogOnlyScheduler satisfies the producer contract and logs each call (logging.md).
import { describeSchedulerProducerContract, InMemoryLogger } from "@sta/application/testing";
import { describe, expect, it } from "vitest";
import { LogOnlyScheduler } from "./log-only-scheduler.js";

describeSchedulerProducerContract({ describe, it, expect }, "LogOnlyScheduler", {
  make: () => new LogOnlyScheduler({ logger: new InMemoryLogger(), engine: "db" }),
});

describe("LogOnlyScheduler records", () => {
  it("logs hand-offs and withdrawals at debug with runId, attempt and engine", async () => {
    const logger = new InMemoryLogger();
    const scheduler = new LogOnlyScheduler({ logger, engine: "bullmq" });

    await scheduler.scheduleRun({
      runId: "r1",
      attempt: 1,
      dueAt: new Date("2026-12-05T01:00:00.000Z"),
      correlationId: "c1",
    });
    await scheduler.unscheduleRun("r1");

    expect(logger.entries).toEqual([
      {
        level: "debug",
        event: "scheduler.run_scheduled",
        msg: "scheduler.run_scheduled",
        fields: { runId: "r1", attempt: 1, engine: "bullmq", dueAt: "2026-12-05T01:00:00.000Z" },
      },
      {
        level: "debug",
        event: "scheduler.run_unscheduled",
        msg: "scheduler.run_unscheduled",
        fields: { runId: "r1", attempt: null, engine: "bullmq" },
      },
    ]);
  });
});
