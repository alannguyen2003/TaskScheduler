import type { SchedulerPort } from "../ports/scheduler.js";
import type { TestApi } from "./test-api.js";

export interface SchedulerProducerHarness<T extends SchedulerPort = SchedulerPort> {
  readonly make: () => T | Promise<T>;
  /**
   * The deliverable runs, per run its current `{ attempt, dueAt }`, for implementations that
   * expose state. Without a probe only "resolves" behaviour is checked.
   */
  readonly probe?: (scheduler: T) => ReadonlyMap<string, { attempt: number; dueAt: Date }>;
}

const delivery = (runId: string, dueAt: string, attempt = 1) => ({
  runId,
  attempt,
  dueAt: new Date(dueAt),
  correlationId: "corr-contract",
});

/**
 * Producer-half obligations of `SchedulerPort` (contracts/scheduler-port.md P1, P2, P4).
 * Feature 003's engine suites must include this suite.
 */
export function describeSchedulerProducerContract<T extends SchedulerPort>(
  t: TestApi,
  label: string,
  harness: SchedulerProducerHarness<T>,
): void {
  const { probe } = harness;

  t.describe(`SchedulerPort producer contract: ${label}`, () => {
    t.it("P1: scheduleRun resolves, and repeating it with the same due time is a no-op", async () => {
      const scheduler = await harness.make();

      await t
        .expect(scheduler.scheduleRun(delivery("run-a", "2026-12-05T01:00:00.000Z")))
        .resolves.toBeUndefined();
      await t
        .expect(scheduler.scheduleRun(delivery("run-a", "2026-12-05T01:00:00.000Z")))
        .resolves.toBeUndefined();

      if (probe) {
        const current = probe(scheduler);
        t.expect(current.size).toBe(1);
        t.expect(current.get("run-a")?.dueAt.toISOString()).toBe("2026-12-05T01:00:00.000Z");
      }
    });

    t.it("P1: a new due time for the same (run, attempt) replaces the earlier hand-off", async () => {
      const scheduler = await harness.make();

      await scheduler.scheduleRun(delivery("run-a", "2026-12-05T01:00:00.000Z"));
      await scheduler.scheduleRun(delivery("run-a", "2026-12-04T12:00:00.000Z"));

      if (probe) {
        const current = probe(scheduler);
        t.expect(current.size).toBe(1);
        t.expect(current.get("run-a")?.attempt).toBe(1);
        t.expect(current.get("run-a")?.dueAt.toISOString()).toBe("2026-12-04T12:00:00.000Z");
      }
    });

    t.it("P2: unscheduleRun withdraws the run and is a no-op for unknown or withdrawn runs", async () => {
      const scheduler = await harness.make();

      await t.expect(scheduler.unscheduleRun("never-scheduled")).resolves.toBeUndefined();
      await scheduler.scheduleRun(delivery("run-b", "2026-12-05T01:00:00.000Z"));
      await t.expect(scheduler.unscheduleRun("run-b")).resolves.toBeUndefined();
      await t.expect(scheduler.unscheduleRun("run-b")).resolves.toBeUndefined();

      if (probe) t.expect(probe(scheduler).has("run-b")).toBe(false);
    });

    t.it("P4: a run withdrawn by unscheduleRun becomes deliverable again on scheduleRun", async () => {
      const scheduler = await harness.make();

      await scheduler.scheduleRun(delivery("run-c", "2026-12-05T01:00:00.000Z"));
      await scheduler.unscheduleRun("run-c");
      await scheduler.scheduleRun(delivery("run-c", "2026-12-05T01:00:00.000Z"));

      if (probe) t.expect(probe(scheduler).get("run-c")?.attempt).toBe(1);
    });
  });
}
