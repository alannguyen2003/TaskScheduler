// 002 T066 — PauseSchedule, and the shared lifecycle flow's race handling (FR-030, FR-031, FR-036).
import { InvalidStateTransitionError, ScheduleNotFoundError } from "@sta/domain";
import { beforeEach, describe, expect, it } from "vitest";
import { buildSchedule, nextTestId } from "../../testing/schedule-builders.js";
import { createScheduleTestKit, type ScheduleTestKit } from "../../testing/schedule-test-kit.js";
import { CancelSchedule } from "./cancel-schedule.js";
import { PauseSchedule } from "./pause-schedule.js";

const NOW = "2026-12-04T10:00:00.000Z";

let kit: ScheduleTestKit;
let pause: PauseSchedule;
let scheduleId: string;
let runId: string;

beforeEach(async () => {
  kit = createScheduleTestKit({ now: NOW });
  pause = new PauseSchedule(kit.deps, kit.options);
  const { schedule, run } = buildSchedule({ now: new Date("2026-12-04T09:00:00.000Z") });
  await kit.repository.insert(schedule, run);
  scheduleId = schedule.id;
  runId = run.id;
});

describe("PauseSchedule", () => {
  it("AS1: pauses, holds the run unchanged, withdraws it and shows no next run", async () => {
    const before = kit.store.runs.get(runId);

    const summary = await pause.execute({ id: scheduleId });

    expect(summary).toMatchObject({ status: "paused", nextRunAt: null, updatedAt: new Date(NOW) });
    expect(kit.store.runs.get(runId)).toEqual(before);
    expect(kit.scheduler.unscheduled).toEqual([runId]);
    expect(kit.logger.byEvent("schedule.paused")[0]?.fields).toEqual({
      scheduleId,
      engine: "db",
      heldRunIds: [runId],
    });
  });

  it("still succeeds when the withdrawal fails, and logs it", async () => {
    kit.scheduler.failNext(1);

    await expect(pause.execute({ id: scheduleId })).resolves.toMatchObject({ status: "paused" });
    expect(kit.logger.byEvent("schedule.withdraw_failed")[0]?.fields).toMatchObject({
      scheduleId,
      runId,
      attempt: 1,
      engine: "db",
    });
  });

  it("refuses to pause a paused schedule, logs the refusal and changes nothing", async () => {
    await pause.execute({ id: scheduleId });
    const before = kit.store.schedules.get(scheduleId);

    await expect(pause.execute({ id: scheduleId })).rejects.toThrow(InvalidStateTransitionError);
    expect(kit.store.schedules.get(scheduleId)).toEqual(before);
    expect(kit.logger.byEvent("schedule.state_transition_refused")[0]?.fields).toEqual({
      scheduleId,
      engine: "db",
      from: "paused",
      action: "pause",
    });
  });

  it("AS8: answers SCHEDULE_NOT_FOUND for an unknown id", async () => {
    await expect(pause.execute({ id: nextTestId() })).rejects.toThrow(ScheduleNotFoundError);
  });
});

describe("lifecycle races (FR-036, US4-AS7)", () => {
  it("re-decides a pause that lost to a cancel: refused against the new status, nothing overwritten", async () => {
    const cancel = new CancelSchedule(kit.deps, kit.options);
    const save = kit.repository.save.bind(kit.repository);
    let raced = false;
    kit.repository.save = async (schedule, change, expectedVersion) => {
      if (!raced) {
        raced = true;
        await cancel.execute({ id: scheduleId });
      }
      return save(schedule, change, expectedVersion);
    };

    await expect(pause.execute({ id: scheduleId })).rejects.toMatchObject({
      code: "INVALID_STATE_TRANSITION",
      from: "cancelled",
    });
    expect(kit.store.schedules.get(scheduleId)?.status).toBe("cancelled");
    expect(kit.logger.byEvent("schedule.concurrent_modification_retried")).toHaveLength(1);
  });

  it("re-decides a cancel that lost to a pause: applied to the new status", async () => {
    const cancel = new CancelSchedule(kit.deps, kit.options);
    const save = kit.repository.save.bind(kit.repository);
    let raced = false;
    kit.repository.save = async (schedule, change, expectedVersion) => {
      if (!raced) {
        raced = true;
        await pause.execute({ id: scheduleId });
      }
      return save(schedule, change, expectedVersion);
    };

    await expect(cancel.execute({ id: scheduleId })).resolves.toMatchObject({ status: "cancelled" });
    expect(kit.store.runs.get(runId)).toMatchObject({ status: "cancelled", cancelReason: "USER_CANCELLED" });
  });

  it("refuses after a second lost race instead of retrying forever", async () => {
    const save = kit.repository.save.bind(kit.repository);
    kit.repository.save = (schedule, change, expectedVersion) => {
      const stored = kit.store.schedules.get(scheduleId);
      if (stored) kit.store.schedules.set(scheduleId, { ...stored, version: stored.version + 1 });
      return save(schedule, change, expectedVersion);
    };

    await expect(pause.execute({ id: scheduleId })).rejects.toMatchObject({
      code: "INVALID_STATE_TRANSITION",
      from: "active",
      action: "pause",
    });
    expect(kit.store.schedules.get(scheduleId)?.status).toBe("active");
  });
});
