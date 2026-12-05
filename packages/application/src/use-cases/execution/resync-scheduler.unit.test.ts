// 003 T075 — ResyncScheduler (research R10): open runs due within the lookahead are handed off
// again, idempotently, and active recurring schedules that lost their pending run are repaired
// (FR-027–FR-029).
import type { ScheduleStatus } from "@sta/domain";
import { beforeEach, describe, expect, it } from "vitest";
import type { ExecutionQueries } from "../../ports/execution-queries.js";
import { buildRetryingRun } from "../../testing/execution-builders.js";
import { createExecutionTestKit, type ExecutionTestKit } from "../../testing/execution-test-kit.js";
import { ResyncScheduler } from "./resync-scheduler.js";

const LOOKAHEAD_MS = 120_000;
const EVERY_MINUTE = { expr: "* * * * *", timezone: "UTC" } as const;
const nextMinute = (after: Date) => new Date(Math.floor(after.getTime() / 60_000) * 60_000 + 60_000);

let kit: ExecutionTestKit;
let resync: ResyncScheduler;

const make = (queries: ExecutionQueries = kit.queries): ResyncScheduler =>
  new ResyncScheduler({ ...kit.deps, queries }, { ...kit.options, lookaheadMs: LOOKAHEAD_MS });

beforeEach(() => {
  kit = createExecutionTestKit({ now: "2026-12-04T10:00:00.000Z" });
  kit.cron.define({ ...EVERY_MINUTE, next: nextMinute });
  resync = make();
});

const inMs = (ms: number) => new Date(kit.clock.now().getTime() + ms);

function setStatus(scheduleId: string, status: ScheduleStatus): void {
  const props = kit.store.schedules.get(scheduleId);
  if (!props) throw new Error("no schedule");
  kit.store.schedules.set(scheduleId, { ...props, status });
}

/** A one-off due at `dueAt`, its run never handed off (the api's hand-off was lost). */
const seedOneOff = (dueAt: Date, correlationId = "corr-origin") =>
  kit.seedSchedule({ firstDueAt: dueAt, correlationId });

/** An active every-minute schedule whose pending run was lost. */
async function seedCronWithoutPending(correlationId = "corr-cron") {
  const { scheduleId, runId } = await kit.seedSchedule({
    cron: EVERY_MINUTE,
    firstDueAt: inMs(60_000),
    correlationId,
  });
  kit.store.runs.delete(runId);
  return scheduleId;
}

describe("ResyncScheduler: hand-offs (FR-027)", () => {
  it("hands off pending and retrying runs due within the lookahead, with attempt, due time and origin", async () => {
    const pending = await seedOneOff(inMs(30_000), "corr-a");
    // A one-off whose run failed twice and waits for attempt 3 (replacing its pending run).
    const retryOwner = await seedOneOff(inMs(45_000), "corr-b");
    kit.store.runs.delete(retryOwner.runId);
    const retryingRun = buildRetryingRun(retryOwner.scheduleId, {
      scheduledAt: inMs(-60_000),
      currentAt: inMs(90_000),
      failedAttempts: 2,
    });
    kit.store.seedExecution(retryingRun);
    await seedOneOff(inMs(LOOKAHEAD_MS + 1)); // beyond the horizon

    const result = await resync.execute("periodic");

    expect(result).toMatchObject({ handedOff: 2 });
    const current = kit.scheduler.current();
    expect(current.size).toBe(2);
    expect(current.get(pending.runId)).toMatchObject({
      attempt: 1,
      dueAt: pending.dueAt,
      correlationId: "corr-a",
    });
    expect(current.get(retryingRun.run.id)).toMatchObject({
      attempt: 3,
      dueAt: inMs(90_000),
      correlationId: "corr-b",
    });
  });

  it.each<ScheduleStatus>(["paused", "cancelled", "completed"])(
    "does not hand off runs of a %s schedule",
    async (status) => {
      const { scheduleId } = await seedOneOff(inMs(30_000));
      setStatus(scheduleId, status);

      expect(await resync.execute("periodic")).toMatchObject({ handedOff: 0 });
      expect(kit.scheduler.calls).toEqual([]);
    },
  );

  it("pages through more than 500 runs, handing each off once", async () => {
    const runIds = new Set<string>();
    for (let i = 0; i < 1203; i += 1) runIds.add((await seedOneOff(inMs(1000 + i))).runId);

    expect(await resync.execute("startup")).toMatchObject({ handedOff: 1203 });
    expect(new Set(kit.scheduler.scheduled.map((d) => d.runId))).toEqual(runIds);
    expect(kit.scheduler.scheduled).toHaveLength(1203);
  });

  it("gives the same deliveries on a second pass, never a second one", async () => {
    await seedOneOff(inMs(30_000));
    await seedOneOff(inMs(60_000));
    await resync.execute("periodic");
    const first = new Map(kit.scheduler.current());

    await resync.execute("periodic");

    expect(kit.scheduler.current()).toEqual(first);
    for (const runId of first.keys()) {
      expect(new Set(kit.scheduler.scheduled.filter((d) => d.runId === runId).map((d) => d.attempt))).toEqual(
        new Set([1]),
      );
    }
  });

  it("logs a failed hand-off and carries on with the rest of the pass", async () => {
    const first = await seedOneOff(inMs(30_000));
    const second = await seedOneOff(inMs(40_000));
    kit.scheduler.failNext(1);

    const result = await resync.execute("periodic");

    expect(result).toMatchObject({ handedOff: 1 });
    const failed = kit.logger.byEvent("schedule.handoff_failed");
    expect(failed).toHaveLength(1);
    const failedRunId = failed[0]?.fields.runId;
    expect([first.runId, second.runId]).toContain(failedRunId);
    expect(kit.scheduler.current().size).toBe(1);
  });
});

describe("ResyncScheduler: repair (FR-028)", () => {
  it("plans the next occurrence of an active cron schedule with no pending run, and hands it off", async () => {
    const scheduleId = await seedCronWithoutPending();

    const result = await resync.execute("periodic");

    expect(result).toMatchObject({ repaired: 1, handedOff: 1 });
    const runs = kit.store.runsOf(scheduleId);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "pending", scheduledAt: nextMinute(kit.clock.now()) });
    expect(kit.scheduler.current().get(runs[0]!.id)).toMatchObject({
      attempt: 1,
      dueAt: nextMinute(kit.clock.now()),
      correlationId: "corr-cron",
    });
    expect(kit.logger.byEvent("run.next_materialized")[0]?.fields).toMatchObject({
      scheduleId,
      nextRunId: runs[0]!.id,
      trigger: "repair",
    });
  });

  it("leaves paused and cancelled recurring schedules alone", async () => {
    setStatus(await seedCronWithoutPending(), "paused");
    setStatus(await seedCronWithoutPending(), "cancelled");

    expect(await resync.execute("periodic")).toMatchObject({ repaired: 0 });
    expect(kit.store.runs.size).toBe(0);
  });

  it("repairs once: a second pass finds the pending run and plans nothing", async () => {
    const scheduleId = await seedCronWithoutPending();
    await resync.execute("periodic");

    expect(await resync.execute("periodic")).toMatchObject({ repaired: 0 });
    expect(kit.store.runsOf(scheduleId)).toHaveLength(1);
  });

  it("logs a schedule it cannot repair and carries on with the others", async () => {
    const broken = await seedCronWithoutPending();
    const fine = await seedCronWithoutPending();
    kit.repository.beforeSave = (schedule) => {
      if (schedule.id === broken) throw new Error("db write failed");
    };

    expect(await resync.execute("periodic")).toMatchObject({ repaired: 1 });
    expect(kit.store.runsOf(fine)).toHaveLength(1);
    expect(kit.logger.byEvent("resync.failed")[0]).toMatchObject({
      level: "warn",
      fields: { scheduleId: broken },
    });
  });
});

describe("ResyncScheduler: reporting (FR-029)", () => {
  it("logs resync.completed with handedOff, repaired, durationMs and trigger", async () => {
    await seedOneOff(inMs(30_000));
    await seedCronWithoutPending();

    await resync.execute("startup");

    expect(kit.logger.byEvent("resync.completed")[0]).toMatchObject({
      level: "info",
      fields: { handedOff: 2, repaired: 1, durationMs: 0, trigger: "startup", engine: "db" },
    });
  });

  it("asks for runs due by now + lookahead", async () => {
    const horizons: Date[] = [];
    const spying = make({
      findDueForHandOff: (until) => {
        horizons.push(until);
        return Promise.resolve([]);
      },
      findStalled: () => Promise.resolve([]),
      findActiveCronWithoutPending: () => Promise.resolve([]),
    });

    await spying.execute("periodic");

    expect(horizons).toEqual([inMs(LOOKAHEAD_MS)]);
  });

  it("logs resync.failed (error) and resolves when a query fails", async () => {
    const failing = make({
      findDueForHandOff: () => Promise.reject(new Error("db down")),
      findStalled: () => Promise.resolve([]),
      findActiveCronWithoutPending: () => Promise.resolve([]),
    });

    await expect(failing.execute("periodic")).resolves.toEqual({ handedOff: 0, repaired: 0 });
    expect(kit.logger.byEvent("resync.failed")[0]).toMatchObject({
      level: "error",
      fields: { trigger: "periodic" },
    });
    expect(kit.logger.byEvent("resync.completed")).toEqual([]);
  });
});
