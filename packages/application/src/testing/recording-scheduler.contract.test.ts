import { describe, expect, it } from "vitest";
import { RecordingScheduler } from "./recording-scheduler.js";
import { describeSchedulerProducerContract } from "./scheduler-producer.contract.js";

describeSchedulerProducerContract({ describe, it, expect }, "RecordingScheduler", {
  make: () => new RecordingScheduler(),
  probe: (scheduler) => scheduler.current(),
});

describe("RecordingScheduler", () => {
  const delivery = {
    runId: "r1",
    attempt: 1,
    dueAt: new Date("2026-12-05T01:00:00.000Z"),
    correlationId: "c",
  };

  it("records successful calls", async () => {
    const scheduler = new RecordingScheduler();
    await scheduler.scheduleRun(delivery);
    await scheduler.unscheduleRun("r1");

    expect(scheduler.scheduled).toEqual([delivery]);
    expect(scheduler.unscheduled).toEqual(["r1"]);
  });

  it("fails the next n calls without changing state, then recovers", async () => {
    const scheduler = new RecordingScheduler();
    scheduler.failNext(2, new Error("down"));

    await expect(scheduler.scheduleRun(delivery)).rejects.toThrow("down");
    await expect(scheduler.unscheduleRun("r1")).rejects.toThrow("down");
    await expect(scheduler.scheduleRun(delivery)).resolves.toBeUndefined();

    expect(scheduler.calls.map((call) => call.failed)).toEqual([true, true, false]);
    expect(scheduler.scheduled).toHaveLength(1);
    expect(scheduler.current().size).toBe(1);
  });

  it("can fail every call", async () => {
    const scheduler = new RecordingScheduler();
    scheduler.failNext(Infinity);

    for (let i = 0; i < 5; i += 1) await expect(scheduler.scheduleRun(delivery)).rejects.toThrow();
    expect(scheduler.current().size).toBe(0);
  });
});
