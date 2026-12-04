// 002 T066 — CancelSchedule (FR-033).
import { InvalidStateTransitionError } from "@sta/domain";
import { beforeEach, describe, expect, it } from "vitest";
import { buildSchedule } from "../../testing/schedule-builders.js";
import { createScheduleTestKit, type ScheduleTestKit } from "../../testing/schedule-test-kit.js";
import { CancelSchedule } from "./cancel-schedule.js";
import { PauseSchedule } from "./pause-schedule.js";

let kit: ScheduleTestKit;
let cancel: CancelSchedule;
let scheduleId: string;
let runId: string;

beforeEach(async () => {
  kit = createScheduleTestKit({ now: "2026-12-04T10:00:00.000Z" });
  cancel = new CancelSchedule(kit.deps, kit.options);
  const { schedule, run } = buildSchedule({ now: new Date("2026-12-04T09:00:00.000Z") });
  await kit.repository.insert(schedule, run);
  scheduleId = schedule.id;
  runId = run.id;
});

describe("CancelSchedule", () => {
  it("AS5: cancels an active schedule and its pending run with USER_CANCELLED, and withdraws it", async () => {
    const summary = await cancel.execute({ id: scheduleId });

    expect(summary).toMatchObject({ status: "cancelled", nextRunAt: null });
    expect(kit.store.runs.get(runId)).toMatchObject({
      status: "cancelled",
      cancelReason: "USER_CANCELLED",
      nextAttemptAt: null,
    });
    expect(summary.lastRun).toMatchObject({ id: runId, status: "cancelled" });
    expect(kit.scheduler.unscheduled).toEqual([runId]);
    expect(kit.logger.byEvent("schedule.cancelled")[0]?.fields).toEqual({
      scheduleId,
      engine: "db",
      cancelledRunIds: [runId],
      skippedRunIds: [],
    });
  });

  it("cancels a paused schedule's held run the same way (pause, then cancel)", async () => {
    await new PauseSchedule(kit.deps, kit.options).execute({ id: scheduleId });

    await expect(cancel.execute({ id: scheduleId })).resolves.toMatchObject({ status: "cancelled" });
    expect(kit.store.runs.get(runId)?.cancelReason).toBe("USER_CANCELLED");
  });

  it("leaves a run that started executing meanwhile alone, and does not withdraw it", async () => {
    const find = kit.repository.findById.bind(kit.repository);
    kit.repository.findById = async (id) => {
      const loaded = await find(id);
      kit.store.setRunStatus(runId, "running"); // a worker starts it right after we loaded
      return loaded;
    };

    await expect(cancel.execute({ id: scheduleId })).resolves.toMatchObject({ status: "cancelled" });
    expect(kit.store.runs.get(runId)?.status).toBe("running");
    expect(kit.scheduler.unscheduled).toEqual([]);
    expect(kit.logger.byEvent("schedule.cancelled")[0]?.fields).toMatchObject({
      cancelledRunIds: [],
      skippedRunIds: [runId],
    });
  });

  it("still succeeds when the withdrawal fails", async () => {
    kit.scheduler.failNext(1);

    await expect(cancel.execute({ id: scheduleId })).resolves.toMatchObject({ status: "cancelled" });
    expect(kit.logger.byEvent("schedule.withdraw_failed")).toHaveLength(1);
  });

  it("refuses to cancel a cancelled schedule", async () => {
    await cancel.execute({ id: scheduleId });

    await expect(cancel.execute({ id: scheduleId })).rejects.toThrow(InvalidStateTransitionError);
  });
});
