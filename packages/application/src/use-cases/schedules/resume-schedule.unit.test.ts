// 002 T066 — ResumeSchedule: every branch of FR-032 with FakeClock (research R8).
import { InvalidStateTransitionError, TaskRun } from "@sta/domain";
import { beforeEach, describe, expect, it } from "vitest";
import { buildSchedule } from "../../testing/schedule-builders.js";
import { createScheduleTestKit, type ScheduleTestKit } from "../../testing/schedule-test-kit.js";
import { PauseSchedule } from "./pause-schedule.js";
import { ResumeSchedule } from "./resume-schedule.js";

const CREATED = new Date("2026-12-04T09:00:00.000Z");
const PAUSED_AT = "2026-12-04T10:00:00.000Z";
const DUE = new Date("2026-12-05T01:00:00.000Z");
const CRON = { expr: "0 8 * * *", timezone: "Asia/Ho_Chi_Minh" };

let kit: ScheduleTestKit;
let resume: ResumeSchedule;

async function pausedSchedule(options: { cron?: boolean } = {}) {
  const { schedule, run } = buildSchedule({
    now: CREATED,
    firstDueAt: DUE,
    ...(options.cron ? { cron: CRON } : {}),
  });
  await kit.repository.insert(schedule, run);
  await new PauseSchedule(kit.deps, kit.options).execute({ id: schedule.id });
  kit.scheduler.calls.length = 0;
  return { id: schedule.id, runId: run.id };
}

beforeEach(() => {
  kit = createScheduleTestKit({ now: PAUSED_AT });
  resume = new ResumeSchedule(kit.deps, kit.options);
});

describe("ResumeSchedule", () => {
  it("AS2: hands the same run off again at its original time when it is still ahead", async () => {
    const { id, runId } = await pausedSchedule();
    const before = kit.store.runs.get(runId);

    const summary = await resume.execute({ id });

    expect(summary).toMatchObject({ status: "active", nextRunAt: DUE });
    expect(kit.store.runs.get(runId)).toEqual(before);
    expect(kit.store.runsOf(id)).toHaveLength(1);
    expect(kit.scheduler.scheduled).toEqual([{ runId, attempt: 1, dueAt: DUE, correlationId: "corr-test" }]);
    expect(kit.scheduler.current().get(runId)?.dueAt).toEqual(DUE);
  });

  it("AS4: makes a late one-off run due now, keeping its planned time", async () => {
    const { id, runId } = await pausedSchedule();
    kit.clock.set("2026-12-06T00:00:00.000Z");

    const summary = await resume.execute({ id });

    expect(summary.nextRunAt).toEqual(new Date("2026-12-06T00:00:00.000Z"));
    expect(kit.store.runs.get(runId)).toMatchObject({ scheduledAt: DUE, status: "pending" });
    expect(kit.scheduler.scheduled[0]?.dueAt).toEqual(new Date("2026-12-06T00:00:00.000Z"));
  });

  it("AS3: cancels a late cron run with PAUSED and creates one run at the next occurrence", async () => {
    const { id, runId } = await pausedSchedule({ cron: true });
    const resumedAt = new Date("2026-12-09T03:00:00.000Z");
    const next = new Date("2026-12-10T01:00:00.000Z");
    kit.clock.set(resumedAt);
    kit.cron.define({ ...CRON, after: resumedAt, next });

    const summary = await resume.execute({ id });

    expect(summary).toMatchObject({ status: "active", nextRunAt: next });
    expect(kit.store.runs.get(runId)).toMatchObject({ status: "cancelled", cancelReason: "PAUSED" });
    const open = kit.store.runsOf(id).filter((run) => run.status === "pending");
    expect(open).toHaveLength(1);
    expect(open[0]?.scheduledAt).toEqual(next);
    expect(kit.scheduler.unscheduled).toEqual([runId]);
    expect(kit.scheduler.scheduled.map((d) => [d.runId, d.dueAt])).toEqual([[open[0]?.id, next]]);
    expect(kit.logger.byEvent("schedule.resumed")[0]?.fields).toEqual({
      scheduleId: id,
      engine: "db",
      handedOffRunIds: [open[0]?.id],
      cancelledRunIds: [runId],
    });
  });

  it("does not need the cron calculator when the held cron run is still ahead", async () => {
    const { id, runId } = await pausedSchedule({ cron: true });

    await resume.execute({ id });

    expect(kit.store.runs.get(runId)?.status).toBe("pending");
  });

  it("makes a late retrying run due now instead of cancelling it", async () => {
    const { id, runId } = await pausedSchedule({ cron: true });
    const held = kit.store.runs.get(runId);
    if (!held) throw new Error("no run");
    kit.store.runs.set(runId, TaskRun.rehydrate({ ...held, status: "retrying", attemptCount: 1 }).snapshot());
    kit.clock.set("2026-12-09T03:00:00.000Z");

    await resume.execute({ id });

    expect(kit.store.runs.get(runId)).toMatchObject({
      status: "retrying",
      nextAttemptAt: new Date("2026-12-09T03:00:00.000Z"),
    });
    expect(kit.scheduler.scheduled[0]).toMatchObject({ runId, attempt: 2 });
  });

  it("replaces an earlier hand-off when a pause's withdrawal had failed (FR-032)", async () => {
    const { schedule, run } = buildSchedule({ now: CREATED, firstDueAt: DUE });
    await kit.repository.insert(schedule, run);
    await kit.scheduler.scheduleRun({ runId: run.id, attempt: 1, dueAt: DUE, correlationId: "c0" });
    kit.scheduler.failNext(1);
    await new PauseSchedule(kit.deps, kit.options).execute({ id: schedule.id });
    kit.clock.set("2026-12-06T00:00:00.000Z");

    await resume.execute({ id: schedule.id });

    expect(kit.scheduler.current().get(run.id)?.dueAt).toEqual(new Date("2026-12-06T00:00:00.000Z"));
  });

  it("still succeeds when the hand-off fails; the run stays stored as pending (SC-007)", async () => {
    const { id, runId } = await pausedSchedule();
    kit.scheduler.failNext(1);

    await expect(resume.execute({ id })).resolves.toMatchObject({ status: "active" });
    expect(kit.store.runs.get(runId)?.status).toBe("pending");
    expect(kit.logger.byEvent("schedule.handoff_failed")).toHaveLength(1);
  });

  it("refuses to resume an active schedule", async () => {
    const { schedule, run } = buildSchedule({ now: CREATED });
    await kit.repository.insert(schedule, run);

    await expect(resume.execute({ id: schedule.id })).rejects.toThrow(InvalidStateTransitionError);
  });
});
