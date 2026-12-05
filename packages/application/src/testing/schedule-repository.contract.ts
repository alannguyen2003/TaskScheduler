import { AttemptRecord, Schedule, ScheduleChange, TaskRun, type RunStatus } from "@sta/domain";
import {
  ConcurrentModificationError,
  IdempotencyKeyTakenError,
  type ScheduleRepository,
} from "../ports/schedule-repository.js";
import { buildRetryingRun, buildRunningRun, type SeededExecution } from "./execution-builders.js";
import { buildSchedule, nextTestId } from "./schedule-builders.js";
import type { TestApi } from "./test-api.js";

export interface ScheduleRepositoryFixture {
  readonly repository: ScheduleRepository;
  /**
   * Changes a stored run's status directly and bumps its version, as a concurrent write by
   * another worker would (003 research R3).
   */
  readonly forceRunStatus: (runId: string, status: RunStatus) => Promise<void>;
  readonly runStatus: (runId: string) => Promise<RunStatus | undefined>;
  /** Stores a run with its attempt rows as given, for a schedule already inserted (003). */
  readonly seed: (execution: SeededExecution) => Promise<void>;
  /** A run's stored attempts, by attempt number (003). */
  readonly attempts: (runId: string) => Promise<readonly AttemptRecord[]>;
}

export interface ScheduleRepositoryHarness {
  /** A repository over an empty store. */
  readonly make: () => Promise<ScheduleRepositoryFixture>;
}

const earlier = new Date("2026-12-04T09:00:00.000Z");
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

    // 003: rewritten from 002's "skips a run that is no longer open" (approved): run writes are
    // now guarded by the run's loaded version, not by its status (003 research R3).
    t.it("skips a run whose stored version moved on since it was loaded, and reports it", async () => {
      const { repository, forceRunStatus, runStatus } = await harness.make();
      const { schedule, run } = buildSchedule();
      await repository.insert(schedule, run);
      const loaded = await repository.findById(schedule.id);
      const held = loaded?.openRuns[0];
      if (!loaded || !held) throw new Error("not loaded");

      await forceRunStatus(run.id, "running"); // a concurrent write: bumps the run's version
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

    // ---- 003: live runs, attempts, version guard -------------------------------------------------

    t.it("loads live runs, including a running one, by schedule id and by run id", async () => {
      const { repository, seed } = await harness.make();
      const { schedule, run } = buildSchedule({ cron: { expr: "0 * * * *", timezone: "UTC" } });
      await repository.insert(schedule, run);
      const executing = buildRunningRun(schedule.id, { scheduledAt: earlier, currentAt: earlier });
      await seed(executing);

      const byId = await repository.findById(schedule.id);
      const byRun = await repository.findByRunId(executing.run.id);
      const byPending = await repository.findByRunId(run.id);

      t.expect(byId?.runningRun?.snapshot()).toEqual(executing.run);
      t.expect(byId?.openRuns.map((r) => r.id)).toEqual([run.id]);
      t.expect(byId?.liveRuns).toHaveLength(2);
      t.expect(byRun?.id).toBe(schedule.id);
      t.expect(byRun?.runningRun?.id).toBe(executing.run.id);
      t.expect(byPending?.id).toBe(schedule.id);
      t.expect(await repository.findByRunId(nextTestId())).toBe(null);
    });

    t.it("does not load finished runs into the aggregate, even by their own id", async () => {
      const { repository, seed } = await harness.make();
      const { schedule, run } = buildSchedule();
      await repository.insert(schedule, run);
      const failed = buildRetryingRun(schedule.id, { scheduledAt: earlier });
      await seed({
        run: { ...failed.run, status: "failed", nextAttemptAt: null },
        attempts: failed.attempts,
      });

      const found = await repository.findByRunId(failed.run.id);

      t.expect(found?.id).toBe(schedule.id);
      t.expect(found?.liveRuns.map((r) => r.id)).toEqual([run.id]);
    });

    t.it("claims a run and materialises the next one in one save (one running, one pending)", async () => {
      const { repository, runStatus, attempts } = await harness.make();
      const { schedule, run } = buildSchedule({ cron: { expr: "0 * * * *", timezone: "UTC" } });
      await repository.insert(schedule, run);
      const loaded = await repository.findById(schedule.id);
      const pending = loaded?.openRuns[0];
      if (!loaded || !pending) throw new Error("not loaded");

      const dueAt = pending.scheduledAt;
      pending.start(1, later);
      const attempt = AttemptRecord.start({
        id: nextTestId(),
        runId: pending.id,
        attemptNo: 1,
        dueAt,
        startedAt: later,
        correlationId: "corr-claim",
      });
      const next = TaskRun.plan({
        id: nextTestId(),
        scheduleId: schedule.id,
        scheduledAt: nextDue,
        now: later,
      });
      const updated = Schedule.rehydrate({ ...loaded.snapshot(), version: loaded.version + 1 }, [
        pending,
        next,
      ]);
      const change = ScheduleChange.of({
        updatedRuns: [pending],
        newRuns: [next],
        toHandOff: [next],
        newAttempts: [attempt],
      });

      const result = await repository.save(updated, change, loaded.version);

      t.expect(result.skippedRunIds).toEqual([]);
      t.expect(await runStatus(pending.id)).toBe("running");
      t.expect(await runStatus(next.id)).toBe("pending");
      t.expect(await attempts(pending.id)).toEqual([attempt]);
      const after = await repository.findById(schedule.id);
      t.expect(after?.version).toBe(loaded.version + 1);
      t.expect(after?.runningRun?.snapshot()).toEqual(pending.snapshot());
    });

    t.it(
      "finishes a running run and its attempt, which 002's open-only rule would have refused",
      async () => {
        const { repository, seed, runStatus, attempts } = await harness.make();
        const { schedule, run } = buildSchedule({ cron: { expr: "0 * * * *", timezone: "UTC" } });
        await repository.insert(schedule, run);
        const executing = buildRunningRun(schedule.id, {
          scheduledAt: earlier,
          currentAt: earlier,
          attemptNo: 2,
        });
        await seed(executing);
        const loaded = await repository.findByRunId(executing.run.id);
        const running = loaded?.runningRun;
        const open = executing.attempts.at(-1);
        if (!loaded || !running || !open) throw new Error("not loaded");

        running.succeed({ ok: true }, later);
        const finished = AttemptRecord.finish(open, { at: later, outcome: "success" });
        const updated = Schedule.rehydrate({ ...loaded.snapshot(), version: loaded.version + 1 }, [
          ...loaded.openRuns,
        ]);
        const change = ScheduleChange.of({ updatedRuns: [running], finishedAttempts: [finished] });

        const result = await repository.save(updated, change, loaded.version);

        t.expect(result.skippedRunIds).toEqual([]);
        t.expect(await runStatus(running.id)).toBe("success");
        t.expect(await attempts(running.id)).toEqual([executing.attempts[0], finished]);
        t.expect((await repository.findById(schedule.id))?.runningRun).toBe(null);
      },
    );

    t.it("skips a finish that lost to a concurrent write on the run, keeping the attempt open", async () => {
      const { repository, seed, forceRunStatus, runStatus, attempts } = await harness.make();
      const { schedule, run } = buildSchedule();
      await repository.insert(schedule, run);
      const executing = buildRunningRun(schedule.id, { scheduledAt: earlier, currentAt: earlier });
      await seed(executing);
      const loaded = await repository.findByRunId(executing.run.id);
      const running = loaded?.runningRun;
      if (!loaded || !running) throw new Error("not loaded");

      await forceRunStatus(running.id, "failed"); // e.g. stall recovery won
      running.succeed({ ok: true }, later);
      const updated = Schedule.rehydrate({ ...loaded.snapshot(), version: loaded.version + 1 }, [
        ...loaded.openRuns,
      ]);

      const result = await repository.save(
        updated,
        ScheduleChange.of({ updatedRuns: [running] }),
        loaded.version,
      );

      t.expect(result.skippedRunIds).toEqual([running.id]);
      t.expect(await runStatus(running.id)).toBe("failed");
      t.expect(await attempts(running.id)).toEqual(executing.attempts);
    });

    t.it("refuses a stale schedule version without writing runs or attempts", async () => {
      const { repository, runStatus, attempts } = await harness.make();
      const { schedule, run } = buildSchedule();
      await repository.insert(schedule, run);
      const loaded = await repository.findById(schedule.id);
      const pending = loaded?.openRuns[0];
      if (!loaded || !pending) throw new Error("not loaded");

      pending.start(1, later);
      const attempt = AttemptRecord.start({
        id: nextTestId(),
        runId: pending.id,
        attemptNo: 1,
        dueAt: pending.scheduledAt,
        startedAt: later,
        correlationId: "corr-stale",
      });
      const updated = Schedule.rehydrate({ ...loaded.snapshot(), version: 5 }, [pending]);
      const change = ScheduleChange.of({ updatedRuns: [pending], newAttempts: [attempt] });

      await t.expect(repository.save(updated, change, 4)).rejects.toThrow(ConcurrentModificationError);

      t.expect(await runStatus(pending.id)).toBe("pending");
      t.expect(await attempts(pending.id)).toEqual([]);
    });
  });
}
