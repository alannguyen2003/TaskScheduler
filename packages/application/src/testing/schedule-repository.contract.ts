import { Schedule, TaskRun, type RunStatus } from "@sta/domain";
import {
  ConcurrentModificationError,
  IdempotencyKeyTakenError,
  type ScheduleRepository,
} from "../ports/schedule-repository.js";
import { buildSchedule, nextTestId } from "./schedule-builders.js";
import type { TestApi } from "./test-api.js";

export interface ScheduleRepositoryFixture {
  readonly repository: ScheduleRepository;
  /** Changes a stored run's status directly, as feature 003's worker would. */
  readonly forceRunStatus: (runId: string, status: RunStatus) => Promise<void>;
  readonly runStatus: (runId: string) => Promise<RunStatus | undefined>;
}

export interface ScheduleRepositoryHarness {
  /** A repository over an empty store. */
  readonly make: () => Promise<ScheduleRepositoryFixture>;
}

const later = new Date("2026-12-04T10:30:00.000Z");
const nextDue = new Date("2026-12-06T01:00:00.000Z");

/** Behaviour every `ScheduleRepository` must share (Constitution V; research R6). */
export function describeScheduleRepositoryContract(
  t: TestApi,
  label: string,
  harness: ScheduleRepositoryHarness,
): void {
  t.describe(`ScheduleRepository contract: ${label}`, () => {
    t.it("finds an inserted schedule by id, with its open run, unchanged", async () => {
      const { repository } = await harness.make();
      const { schedule, run } = buildSchedule({ key: "k-insert", source: "erp", type: "FORM_FILL" });

      await repository.insert(schedule, run);
      const found = await repository.findById(schedule.id);

      t.expect(found?.snapshot()).toEqual(schedule.snapshot());
      t.expect(found?.openRuns.map((r) => r.snapshot())).toEqual([run.snapshot()]);
    });

    t.it("keeps a cron timing", async () => {
      const { repository } = await harness.make();
      const { schedule, run } = buildSchedule({
        cron: { expr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh" },
      });

      await repository.insert(schedule, run);

      t.expect((await repository.findById(schedule.id))?.timing).toEqual({
        kind: "cron",
        expr: "0 8 * * 1-5",
        timezone: "Asia/Ho_Chi_Minh",
      });
    });

    t.it("finds by idempotency key, and answers null for unknown ids and keys", async () => {
      const { repository } = await harness.make();
      const keyed = buildSchedule({ key: "k-find" });
      const unkeyed = buildSchedule();
      await repository.insert(keyed.schedule, keyed.run);
      await repository.insert(unkeyed.schedule, unkeyed.run);

      t.expect((await repository.findByIdempotencyKey("k-find"))?.id).toBe(keyed.schedule.id);
      t.expect(await repository.findByIdempotencyKey("k-unknown")).toBe(null);
      t.expect(await repository.findById(nextTestId())).toBe(null);
    });

    t.it("refuses a second schedule with the same key and stores nothing of it", async () => {
      const { repository } = await harness.make();
      const first = buildSchedule({ key: "k-dup" });
      const second = buildSchedule({ key: "k-dup" });
      await repository.insert(first.schedule, first.run);

      await t
        .expect(repository.insert(second.schedule, second.run))
        .rejects.toThrow(IdempotencyKeyTakenError);
      t.expect(await repository.findById(second.schedule.id)).toBe(null);
      t.expect((await repository.findByIdempotencyKey("k-dup"))?.id).toBe(first.schedule.id);
    });

    t.it("saves a new schedule state, changed runs and new runs together", async () => {
      const { repository, runStatus } = await harness.make();
      const { schedule, run } = buildSchedule();
      await repository.insert(schedule, run);
      const loaded = await repository.findById(schedule.id);
      const held = loaded?.openRuns[0];
      if (!loaded || !held) throw new Error("not loaded");

      held.cancel("PAUSED", later);
      const fresh = TaskRun.plan({
        id: nextTestId(),
        scheduleId: schedule.id,
        scheduledAt: nextDue,
        now: later,
      });
      const updated = Schedule.rehydrate(
        { ...loaded.snapshot(), status: "paused", updatedAt: later, version: loaded.version + 1 },
        [fresh],
      );
      const change = { updatedRuns: [held], newRuns: [fresh], toHandOff: [fresh], toWithdraw: [held] };

      const result = await repository.save(updated, change, loaded.version);

      t.expect(result.skippedRunIds).toEqual([]);
      const after = await repository.findById(schedule.id);
      t.expect(after?.snapshot()).toEqual(updated.snapshot());
      t.expect(after?.openRuns.map((r) => r.snapshot())).toEqual([fresh.snapshot()]);
      t.expect(await runStatus(held.id)).toBe("cancelled");
    });

    t.it("refuses a stale version and writes nothing", async () => {
      const { repository, runStatus } = await harness.make();
      const { schedule, run } = buildSchedule();
      await repository.insert(schedule, run);
      const loaded = await repository.findById(schedule.id);
      const held = loaded?.openRuns[0];
      if (!loaded || !held) throw new Error("not loaded");

      held.cancel("USER_CANCELLED", later);
      const fresh = TaskRun.plan({
        id: nextTestId(),
        scheduleId: schedule.id,
        scheduledAt: nextDue,
        now: later,
      });
      const updated = Schedule.rehydrate({ ...loaded.snapshot(), status: "cancelled", version: 1 }, []);
      const change = { updatedRuns: [held], newRuns: [fresh], toHandOff: [], toWithdraw: [held] };

      await t.expect(repository.save(updated, change, 7)).rejects.toThrow(ConcurrentModificationError);

      const after = await repository.findById(schedule.id);
      t.expect(after?.snapshot()).toEqual(schedule.snapshot());
      t.expect(await runStatus(held.id)).toBe("pending");
      t.expect(await runStatus(fresh.id)).toBeUndefined();
    });

    t.it("skips a run that is no longer open and reports it", async () => {
      const { repository, forceRunStatus, runStatus } = await harness.make();
      const { schedule, run } = buildSchedule();
      await repository.insert(schedule, run);
      const loaded = await repository.findById(schedule.id);
      const held = loaded?.openRuns[0];
      if (!loaded || !held) throw new Error("not loaded");

      await forceRunStatus(run.id, "running");
      held.cancel("USER_CANCELLED", later);
      const updated = Schedule.rehydrate(
        { ...loaded.snapshot(), status: "cancelled", updatedAt: later, version: 1 },
        [],
      );
      const change = { updatedRuns: [held], newRuns: [], toHandOff: [], toWithdraw: [held] };

      const result = await repository.save(updated, change, 0);

      t.expect(result.skippedRunIds).toEqual([run.id]);
      t.expect(await runStatus(run.id)).toBe("running");
      t.expect((await repository.findById(schedule.id))?.status).toBe("cancelled");
    });
  });
}
