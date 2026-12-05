// 002 T013 — Schedule aggregate: creation and rehydration. Lifecycle tests are added in US4 (T064).
import { describe, expect, it } from "vitest";
import { InvalidCronExpressionError, InvalidStateTransitionError, ScheduleInPastError } from "./errors.js";
import { ExecutionSettings } from "./execution-settings.js";
import { IdempotencyKey, RequestFingerprint, SourceName } from "./idempotency.js";
import { TaskPayload } from "./payloads/task-payload.js";
import { AttemptRecord } from "./run-attempt.js";
import { Schedule, ScheduleChange, type CreateScheduleInput } from "./schedule.js";
import { TaskRun } from "./task-run.js";
import { Timing } from "./timing.js";

const now = new Date("2026-12-04T10:00:00.000Z");
const due = new Date("2026-12-04T11:00:00.000Z");

const input = (overrides: Partial<CreateScheduleInput> = {}): CreateScheduleInput => ({
  id: "sch-1",
  runId: "run-1",
  payload: TaskPayload.of(
    "EMAIL",
    { to: ["a@example.test"], subject: "Hi", body: "x" },
    { maxImportFiles: 20 },
  ),
  timing: Timing.once(due),
  settings: ExecutionSettings.of(3, 15_000),
  idempotency: { key: IdempotencyKey.of("erp-1"), fingerprint: RequestFingerprint.of("f".repeat(64)) },
  source: SourceName.of("erp"),
  originCorrelationId: "corr-1",
  firstDueAt: due,
  now,
  ...overrides,
});

describe("Schedule.create", () => {
  it("creates an active schedule with one pending run to hand off", () => {
    const { schedule, change } = Schedule.create(input());

    expect(schedule.snapshot()).toMatchObject({
      id: "sch-1",
      status: "active",
      originCorrelationId: "corr-1",
      createdAt: now,
      updatedAt: now,
      version: 0,
    });
    expect(schedule.type).toBe("EMAIL");
    expect(schedule.openRuns).toHaveLength(1);

    const [run] = change.newRuns;
    expect(run?.snapshot()).toMatchObject({
      id: "run-1",
      scheduleId: "sch-1",
      scheduledAt: due,
      nextAttemptAt: due,
      status: "pending",
    });
    expect(change.toHandOff).toEqual([run]);
    expect(change.updatedRuns).toEqual([]);
    expect(change.toWithdraw).toEqual([]);
  });

  it("refuses a first due time that is not strictly after now", () => {
    expect(() => Schedule.create(input({ firstDueAt: now }))).toThrow(ScheduleInPastError);
  });
});

describe("Schedule.rehydrate", () => {
  it("keeps only open runs and accepts the completed status", () => {
    const { schedule } = Schedule.create(input());
    const open = TaskRun.plan({ id: "r-open", scheduleId: "sch-1", scheduledAt: due, now });
    const closed = TaskRun.plan({ id: "r-closed", scheduleId: "sch-1", scheduledAt: now, now });
    closed.cancel("USER_CANCELLED", now);

    const rehydrated = Schedule.rehydrate({ ...schedule.snapshot(), status: "completed" }, [open, closed]);

    expect(rehydrated.status).toBe("completed");
    expect(rehydrated.openRuns.map((run) => run.id)).toEqual(["r-open"]);
  });
});

// ---- 002 T064: lifecycle (FR-030–FR-034, research R8, SC-004) --------------------------------------

const later = new Date("2026-12-04T10:30:00.000Z");
const afterDue = new Date("2026-12-04T12:00:00.000Z");
const nextOccurrence = { at: new Date("2026-12-05T01:00:00.000Z"), runId: "run-next" };

function inStatus(
  status: "active" | "paused" | "cancelled" | "completed",
  overrides: Partial<CreateScheduleInput> = {},
) {
  const { schedule, change } = Schedule.create(input(overrides));
  const run = change.newRuns[0];
  if (!run) throw new Error("no run");
  const open = status === "active" || status === "paused" ? [run] : [];
  return { schedule: Schedule.rehydrate({ ...schedule.snapshot(), status }, open), run };
}

const cronInput = { timing: Timing.cron("0 8 * * *", "Asia/Ho_Chi_Minh") };

describe("Schedule lifecycle — all 12 action × status combinations (SC-004)", () => {
  const allowed: Record<string, readonly string[]> = {
    pause: ["active"],
    resume: ["paused"],
    cancel: ["active", "paused"],
  };

  for (const action of ["pause", "resume", "cancel"] as const) {
    for (const status of ["active", "paused", "cancelled", "completed"] as const) {
      const ok = allowed[action]?.includes(status) ?? false;
      it(`${action} from ${status} is ${ok ? "allowed" : "refused and changes nothing"}`, () => {
        const { schedule, run } = inStatus(status);
        const before = { schedule: schedule.snapshot(), run: run.snapshot() };
        const act = () =>
          action === "resume" ? schedule.resume(later, nextOccurrence) : schedule[action](later);

        if (ok) {
          act();
          expect(schedule.status).toBe({ pause: "paused", resume: "active", cancel: "cancelled" }[action]);
          expect(schedule.version).toBe(before.schedule.version + 1);
          expect(schedule.snapshot().updatedAt).toEqual(later);
        } else {
          expect(act).toThrow(InvalidStateTransitionError);
          try {
            act();
          } catch (error) {
            expect((error as InvalidStateTransitionError).details).toEqual([
              { path: "status", message: status },
              { path: "action", message: action },
            ]);
          }
          expect(schedule.snapshot()).toEqual(before.schedule);
          expect(run.snapshot()).toEqual(before.run);
        }
      });
    }
  }
});

describe("Schedule.pause", () => {
  it("holds the open run unchanged and withdraws it", () => {
    const { schedule, run } = inStatus("active");
    const before = run.snapshot();

    const change = schedule.pause(later);

    expect(change).toEqual({ updatedRuns: [], newRuns: [], toHandOff: [], toWithdraw: [run] });
    expect(run.snapshot()).toEqual(before);
    expect(schedule.openRuns).toEqual([run]);
  });
});

describe("Schedule.resume", () => {
  it("hands a run whose time is still ahead off again, unchanged (US4-AS2)", () => {
    const { schedule, run } = inStatus("paused");
    const before = run.snapshot();

    const change = schedule.resume(later);

    expect(change).toEqual({ updatedRuns: [], newRuns: [], toHandOff: [run], toWithdraw: [] });
    expect(run.snapshot()).toEqual(before);
  });

  it("makes a late one-off run due now, keeping its planned time (US4-AS4)", () => {
    const { schedule, run } = inStatus("paused");

    const change = schedule.resume(afterDue);

    expect(change.toHandOff).toEqual([run]);
    expect(change.updatedRuns).toEqual([run]);
    expect(run.snapshot()).toMatchObject({ status: "pending", scheduledAt: due, nextAttemptAt: afterDue });
  });

  it("cancels a late cron run with PAUSED and plans the next occurrence (US4-AS3)", () => {
    const { schedule, run } = inStatus("paused", cronInput);

    const change = schedule.resume(afterDue, nextOccurrence);

    expect(run.snapshot()).toMatchObject({
      status: "cancelled",
      cancelReason: "PAUSED",
      nextAttemptAt: null,
    });
    expect(change.toWithdraw).toEqual([run]);
    const [fresh] = change.newRuns;
    expect(fresh?.snapshot()).toMatchObject({
      id: "run-next",
      scheduleId: "sch-1",
      status: "pending",
      scheduledAt: nextOccurrence.at,
      nextAttemptAt: nextOccurrence.at,
    });
    expect(change.toHandOff).toEqual([fresh]);
    expect(schedule.openRuns).toEqual([fresh]);
  });

  it("makes a late retrying cron run due now instead of cancelling it", () => {
    const { schedule, run } = inStatus("paused", cronInput);
    const retrying = TaskRun.rehydrate({ ...run.snapshot(), status: "retrying", attemptCount: 1 });
    const held = Schedule.rehydrate(schedule.snapshot(), [retrying]);

    const change = held.resume(afterDue, nextOccurrence);

    expect(change.newRuns).toEqual([]);
    expect(retrying.snapshot()).toMatchObject({ status: "retrying", nextAttemptAt: afterDue });
    expect(change.toHandOff).toEqual([retrying]);
  });

  it("refuses defensively when a late cron run has no next occurrence", () => {
    const { schedule } = inStatus("paused", cronInput);

    expect(() => schedule.resume(afterDue)).toThrow(InvalidCronExpressionError);
  });
});

// ---- 003 T009: live runs (data-model §1.3) -----------------------------------------------------------

describe("Schedule live runs (003)", () => {
  function withRunning(status: "active" | "paused") {
    const { schedule, run: pending } = inStatus(status, cronInput);
    const runningRun = TaskRun.rehydrate({
      ...TaskRun.plan({ id: "run-running", scheduleId: "sch-1", scheduledAt: now, now }).snapshot(),
      status: "running",
      attemptCount: 1,
      nextAttemptAt: null,
    });
    const aggregate = Schedule.rehydrate(schedule.snapshot(), [runningRun, pending]);
    return { schedule: aggregate, pending, runningRun };
  }

  it("keeps a running run, exposes it as runningRun, and leaves it out of openRuns", () => {
    const { schedule, pending, runningRun } = withRunning("active");

    expect(schedule.runningRun).toBe(runningRun);
    expect(schedule.openRuns).toEqual([pending]);
    expect(schedule.liveRuns).toEqual([runningRun, pending]);
  });

  it("has no runningRun when nothing executes", () => {
    expect(inStatus("active").schedule.runningRun).toBeNull();
  });

  it("pause withdraws only the open run and never touches the running one", () => {
    const { schedule, pending, runningRun } = withRunning("active");
    const before = runningRun.snapshot();

    const change = schedule.pause(later);

    expect(change.toWithdraw).toEqual([pending]);
    expect(runningRun.snapshot()).toEqual(before);
    expect(schedule.runningRun).toBe(runningRun);
  });

  it("resume handles only open runs and keeps the running one", () => {
    const { schedule, pending, runningRun } = withRunning("paused");
    const before = runningRun.snapshot();

    const change = schedule.resume(later, nextOccurrence);

    expect(change.toHandOff).toEqual([pending]);
    expect(runningRun.snapshot()).toEqual(before);
    expect(schedule.liveRuns).toEqual([runningRun, pending]);
  });

  it("cancel cancels only open runs; the running run is left to finish", () => {
    const { schedule, pending, runningRun } = withRunning("active");

    const change = schedule.cancel(later);

    expect(change.updatedRuns).toEqual([pending]);
    expect(runningRun.status).toBe("running");
    expect(schedule.openRuns).toEqual([]);
    expect(schedule.runningRun).toBe(runningRun);
  });
});

describe("ScheduleChange helpers (003)", () => {
  it("builds a change with every list defaulting to empty", () => {
    expect(ScheduleChange.of({})).toEqual({
      updatedRuns: [],
      newRuns: [],
      toHandOff: [],
      toWithdraw: [],
      newAttempts: [],
      finishedAttempts: [],
    });
  });

  it("is empty only when every list is empty, including the optional attempt lists", () => {
    const { run } = inStatus("active");

    expect(ScheduleChange.isEmpty(ScheduleChange.of({}))).toBe(true);
    expect(ScheduleChange.isEmpty({ updatedRuns: [], newRuns: [], toHandOff: [], toWithdraw: [] })).toBe(
      true,
    );
    expect(ScheduleChange.isEmpty(ScheduleChange.of({ toHandOff: [run] }))).toBe(false);
    expect(
      ScheduleChange.isEmpty(
        ScheduleChange.of({
          newAttempts: [
            AttemptRecord.start({
              id: "a",
              runId: run.id,
              attemptNo: 1,
              dueAt: due,
              startedAt: due,
              correlationId: "c",
            }),
          ],
        }),
      ),
    ).toBe(false);
  });
});

describe("Schedule.cancel", () => {
  it("cancels every open run with USER_CANCELLED and withdraws them (US4-AS5)", () => {
    for (const status of ["active", "paused"] as const) {
      const { schedule, run } = inStatus(status);

      const change = schedule.cancel(later);

      expect(run.snapshot()).toMatchObject({ status: "cancelled", cancelReason: "USER_CANCELLED" });
      expect(change).toEqual({ updatedRuns: [run], newRuns: [], toHandOff: [], toWithdraw: [run] });
      expect(schedule.openRuns).toEqual([]);
    }
  });
});
