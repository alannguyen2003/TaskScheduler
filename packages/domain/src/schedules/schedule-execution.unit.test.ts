// 003 T035 — Schedule execution decisions (data-model §1.3): beginAttempt rules 1–4 and 8,
// finishAttempt success and late branches, invariants I3, I4 and I6.
// 003 T060 — the finishAttempt failure matrix (US2, FR-018–FR-021).
// 003 T065 — US3: overlap (rules 5, 6), misfire (rule 7), next-occurrence materialisation,
// ensureNextOccurrence, and invariants I1, I2 and I7.
// 003 T073 — US4: recoverStalled (FR-025, FR-026).
import { describe, expect, it } from "vitest";
import type {
  BeginAttemptInput,
  ExecutionPolicy,
  FinishAttemptInput,
} from "../execution/execution-policy.js";
import { ExecutionSettings } from "./execution-settings.js";
import { TaskPayload } from "./payloads/task-payload.js";
import { AttemptRecord } from "./run-attempt.js";
import { Schedule, ScheduleChange } from "./schedule.js";
import { TaskRun, type RunError } from "./task-run.js";
import type { ScheduleStatus } from "./task-type.js";
import { Timing } from "./timing.js";

const created = new Date("2026-12-04T10:00:00.000Z");
const due = new Date("2026-12-04T11:00:00.000Z");
const startedAt = new Date("2026-12-04T11:00:00.250Z");
const finishedAt = new Date("2026-12-04T11:00:01.000Z");

const policy: ExecutionPolicy = Object.freeze({
  misfirePolicy: "fire_once",
  misfireThresholdMs: 60_000,
  retryBaseDelayMs: 2000,
  retryMaxDelayMs: 60_000,
});

/** A one-off schedule with its pending run, as the repository would load it. */
function oneOff(status: ScheduleStatus = "active", maxAttempts = 3) {
  const { schedule, change } = Schedule.create({
    id: "sch-1",
    runId: "run-1",
    payload: TaskPayload.of(
      "EMAIL",
      { to: ["a@example.test"], subject: "Hi", body: "x" },
      { maxImportFiles: 20 },
    ),
    timing: Timing.once(due),
    settings: ExecutionSettings.of(maxAttempts, 15_000),
    idempotency: null,
    source: null,
    originCorrelationId: "corr-origin",
    firstDueAt: due,
    now: created,
  });
  const run = change.newRuns[0];
  if (!run) throw new Error("no run");
  const loaded = Schedule.rehydrate({ ...schedule.snapshot(), status }, [TaskRun.rehydrate(run.snapshot())]);
  return { schedule: loaded, runId: run.id };
}

const begin = (overrides: Partial<BeginAttemptInput> = {}): BeginAttemptInput => ({
  runId: "run-1",
  attempt: 1,
  deliveryDueAt: due,
  now: startedAt,
  policy,
  next: null,
  attemptId: "att-1",
  correlationId: "corr-delivery",
  random: 0.5,
  ...overrides,
});

/** A schedule whose run has been claimed, with the claimed attempt. */
function claimed(status: ScheduleStatus = "active", maxAttempts = 3) {
  const { schedule } = oneOff("active", maxAttempts);
  const decision = schedule.beginAttempt(begin());
  if (decision.kind !== "claimed") throw new Error(`expected a claim, got ${decision.kind}`);
  const reloaded = Schedule.rehydrate({ ...schedule.snapshot(), status }, [
    TaskRun.rehydrate(decision.run.snapshot()),
  ]);
  return { schedule: reloaded, attempt: decision.attempt };
}

const finish = (attempt: AttemptRecord, overrides: Partial<FinishAttemptInput> = {}): FinishAttemptInput => ({
  attempt,
  now: finishedAt,
  policy,
  random: 0.5,
  outcome: { kind: "success", result: { ok: true } },
  ...overrides,
});

describe("Schedule.beginAttempt: skips (rules 1–4), each with an empty change", () => {
  it.each<ScheduleStatus>(["paused", "cancelled", "completed"])(
    "skips when the schedule is %s (schedule_not_active)",
    (status) => {
      const { schedule } = oneOff(status);
      const version = schedule.version;

      const decision = schedule.beginAttempt(begin());

      expect(decision).toMatchObject({ kind: "skip", reason: "schedule_not_active" });
      expect(ScheduleChange.isEmpty(decision.change)).toBe(true);
      expect(schedule.version).toBe(version);
    },
  );

  it("skips a run the aggregate does not hold as open (run_not_open)", () => {
    const { schedule } = oneOff();

    const decision = schedule.beginAttempt(begin({ runId: "run-unknown" }));

    expect(decision).toMatchObject({ kind: "skip", reason: "run_not_open" });
    expect(ScheduleChange.isEmpty(decision.change)).toBe(true);
  });

  it("skips a delivery for another attempt number (attempt_mismatch)", () => {
    const { schedule } = oneOff();

    const decision = schedule.beginAttempt(begin({ attempt: 2 }));

    expect(decision).toMatchObject({ kind: "skip", reason: "attempt_mismatch" });
    expect(ScheduleChange.isEmpty(decision.change)).toBe(true);
  });

  it("skips a delivery due before the run's planned attempt (stale_delivery)", () => {
    const { schedule } = oneOff();

    const decision = schedule.beginAttempt(begin({ deliveryDueAt: new Date(due.getTime() - 1) }));

    expect(decision).toMatchObject({ kind: "skip", reason: "stale_delivery" });
    expect(ScheduleChange.isEmpty(decision.change)).toBe(true);
  });

  it("does not treat a delivery due later than planned as stale", () => {
    const { schedule } = oneOff();

    expect(schedule.beginAttempt(begin({ deliveryDueAt: new Date(due.getTime() + 1) })).kind).toBe("claimed");
  });
});

describe("Schedule.beginAttempt: the claim (rule 8), one-off", () => {
  it("starts the run and opens attempt 1 with its due time, lag and correlation id", () => {
    const { schedule } = oneOff();
    const version = schedule.version;

    const decision = schedule.beginAttempt(begin());

    if (decision.kind !== "claimed") throw new Error("not claimed");
    expect(decision.run.snapshot()).toMatchObject({
      status: "running",
      attemptCount: 1,
      nextAttemptAt: null,
    });
    expect(decision.attempt).toEqual({
      id: "att-1",
      runId: "run-1",
      attemptNo: 1,
      dueAt: due,
      startedAt,
      finishedAt: null,
      lagMs: 250,
      outcome: "running",
      errorCode: null,
      errorMessage: null,
      correlationId: "corr-delivery",
    });
    expect(decision.next).toBe(null);
    expect(decision.change).toEqual(
      ScheduleChange.of({ updatedRuns: [decision.run], newAttempts: [decision.attempt] }),
    );
    expect(schedule.runningRun).toBe(decision.run);
    expect(schedule.version).toBe(version + 1);
    expect(schedule.snapshot().updatedAt).toEqual(created);
  });

  it("refuses a second delivery of the same attempt after the claim (run_not_open)", () => {
    const { schedule } = oneOff();
    schedule.beginAttempt(begin());
    const version = schedule.version;

    const again = schedule.beginAttempt(begin());

    expect(again).toMatchObject({ kind: "skip", reason: "run_not_open" });
    expect(schedule.version).toBe(version);
  });

  it("keeps I3 and I4: attemptCount matches the attempts, the last one is running", () => {
    const { schedule } = oneOff();

    const decision = schedule.beginAttempt(begin());

    if (decision.kind !== "claimed") throw new Error("not claimed");
    expect(decision.run.attemptCount).toBe(decision.change.newAttempts?.length);
    expect(decision.change.newAttempts?.at(-1)?.outcome).toBe("running");
  });
});

describe("Schedule.finishAttempt: success", () => {
  it.each<ScheduleStatus>(["active", "paused"])(
    "ends the run as success and completes a %s one-off schedule",
    (status) => {
      const { schedule, attempt } = claimed(status);
      const version = schedule.version;

      const decision = schedule.finishAttempt(finish(attempt));

      if (decision.kind !== "finished") throw new Error("not finished");
      expect(decision).toMatchObject({
        runStatus: "success",
        retryAt: null,
        held: false,
        scheduleCompleted: true,
      });
      expect(decision.run.snapshot()).toMatchObject({
        status: "success",
        result: { ok: true },
        nextAttemptAt: null,
      });
      expect(decision.attempt).toMatchObject({ outcome: "success", finishedAt, errorCode: null });
      expect(decision.change).toEqual(
        ScheduleChange.of({ updatedRuns: [decision.run], finishedAttempts: [decision.attempt] }),
      );
      expect(schedule.status).toBe("completed");
      expect(schedule.snapshot().updatedAt).toEqual(finishedAt);
      expect(schedule.version).toBe(version + 1);
    },
  );

  it("leaves a cancelled schedule cancelled", () => {
    const { schedule, attempt } = claimed("cancelled");

    const decision = schedule.finishAttempt(finish(attempt));

    expect(decision).toMatchObject({ kind: "finished", runStatus: "success", scheduleCompleted: false });
    expect(schedule.status).toBe("cancelled");
  });

  it("keeps I6: a completed schedule is one-off and holds no live run", () => {
    const { schedule, attempt } = claimed();

    schedule.finishAttempt(finish(attempt));

    expect(schedule.status).toBe("completed");
    expect(schedule.timing.kind).toBe("once");
    expect(schedule.liveRuns).toEqual([]);
  });
});

describe("Schedule.finishAttempt: late results", () => {
  it("discards a result for a run that is no longer running, with an empty change", () => {
    const { schedule, attempt } = claimed();
    schedule.finishAttempt(finish(attempt));
    const version = schedule.version;

    const late = schedule.finishAttempt(finish(attempt));

    expect(late.kind).toBe("late");
    expect(ScheduleChange.isEmpty(late.change)).toBe(true);
    expect(schedule.version).toBe(version);
  });

  it("discards a result for another attempt number of the running run", () => {
    const { schedule, attempt } = claimed();

    const late = schedule.finishAttempt(finish({ ...attempt, attemptNo: 2 }));

    expect(late.kind).toBe("late");
    expect(schedule.runningRun?.status).toBe("running");
  });

  it("discards a result for an attempt that is already finished", () => {
    const { schedule, attempt } = claimed();
    const done = AttemptRecord.finish(attempt, { at: finishedAt, outcome: "timeout" });

    expect(schedule.finishAttempt(finish(done)).kind).toBe("late");
  });
});

// ---- T060: the failure matrix ---------------------------------------------------------------------

const retryable: RunError = { code: "SMTP_DOWN", message: "smtp unreachable", retryable: true };
const permanent: RunError = { code: "BAD_TEMPLATE", message: "template invalid", retryable: false };
const failWith = (error: RunError, kind: "failed" | "timeout" = "failed") => ({ kind, error }) as const;

/** The schedule as the repository would load it after a save: live runs only, given status. */
function reloaded(schedule: Schedule, status: ScheduleStatus = schedule.status): Schedule {
  return Schedule.rehydrate(
    { ...schedule.snapshot(), status },
    schedule.liveRuns.map((run) => TaskRun.rehydrate(run.snapshot())),
  );
}

/**
 * Drives a one-off run through `n − 1` retryable failures and claims attempt `n`.
 * Each retry is delivered 10 ms after its planned time.
 */
function atAttempt(n: number, maxAttempts = 3) {
  let schedule = oneOff("active", maxAttempts).schedule;
  let deliveryDueAt = due;
  let now = startedAt;
  for (let i = 1; ; i += 1) {
    const decision = schedule.beginAttempt(begin({ attempt: i, deliveryDueAt, now, attemptId: `att-${i}` }));
    if (decision.kind !== "claimed")
      throw new Error(`expected a claim of attempt ${i}, got ${decision.kind}`);
    schedule = reloaded(schedule);
    if (i === n) return { schedule, attempt: decision.attempt, now };
    const failedAt = new Date(now.getTime() + 500);
    const finished = schedule.finishAttempt(
      finish(decision.attempt, { now: failedAt, outcome: failWith(retryable) }),
    );
    if (finished.kind !== "finished" || !finished.retryAt) throw new Error("expected a planned retry");
    schedule = reloaded(schedule);
    deliveryDueAt = finished.retryAt;
    now = new Date(finished.retryAt.getTime() + 10);
  }
}

describe("Schedule.finishAttempt: failures that end the run", () => {
  it("fails the run on a permanent error, records the attempt, and completes the one-off", () => {
    const { schedule, attempt } = claimed();

    const decision = schedule.finishAttempt(finish(attempt, { outcome: failWith(permanent) }));

    expect(decision).toMatchObject({ kind: "finished", runStatus: "failed", retryAt: null, held: false });
    if (decision.kind !== "finished") return;
    expect(decision.run.status).toBe("failed");
    expect(decision.run.lastError).toEqual(permanent);
    expect(decision.run.nextAttemptAt).toBeNull();
    expect(decision.attempt).toMatchObject({
      outcome: "failed",
      errorCode: "BAD_TEMPLATE",
      errorMessage: "template invalid",
      finishedAt,
    });
    expect(decision.change.finishedAttempts).toEqual([decision.attempt]);
    expect(decision.change.toHandOff).toEqual([]);
    expect(decision.scheduleCompleted).toBe(true);
    expect(schedule.status).toBe("completed");
  });

  it("fails the run when a retryable error hits the last allowed attempt (attempts exhausted)", () => {
    const { schedule, attempt, now } = atAttempt(3);
    const failedAt = new Date(now.getTime() + 500);

    const decision = schedule.finishAttempt(finish(attempt, { now: failedAt, outcome: failWith(retryable) }));

    expect(decision).toMatchObject({ kind: "finished", runStatus: "failed", scheduleCompleted: true });
    if (decision.kind !== "finished") return;
    expect(decision.run.attemptCount).toBe(3);
    expect(decision.run.lastError).toEqual(retryable);
    expect(decision.change.toHandOff).toEqual([]);
  });

  it("never retries when maxAttempts is 1", () => {
    const { schedule, attempt } = claimed("active", 1);

    const decision = schedule.finishAttempt(finish(attempt, { outcome: failWith(retryable, "timeout") }));

    expect(decision).toMatchObject({ kind: "finished", runStatus: "failed" });
    if (decision.kind !== "finished") return;
    expect(decision.attempt.outcome).toBe("timeout");
  });

  it("completes a paused one-off when its run fails for good (clarification 3)", () => {
    const { schedule, attempt } = claimed("paused");

    const decision = schedule.finishAttempt(finish(attempt, { outcome: failWith(permanent) }));

    expect(decision).toMatchObject({ kind: "finished", runStatus: "failed", scheduleCompleted: true });
    expect(schedule.status).toBe("completed");
  });
});

describe("Schedule.finishAttempt: retryable failures with attempts left", () => {
  it("plans a retry at now + backoff(1) while active, and hands it off as attempt 2", () => {
    const { schedule, attempt } = claimed();
    const version = schedule.version;

    // backoff(1) at base 2000, r = 0.5: d = 2000, so d/2 + r·d/2 = 1500 ms.
    const decision = schedule.finishAttempt(finish(attempt, { outcome: failWith(retryable), random: 0.5 }));

    expect(decision).toMatchObject({ kind: "finished", runStatus: "retrying", held: false });
    if (decision.kind !== "finished") return;
    const retryAt = new Date(finishedAt.getTime() + 1500);
    expect(decision.retryAt).toEqual(retryAt);
    expect(decision.run).toMatchObject({ status: "retrying", nextAttemptAt: retryAt, attemptCount: 1 });
    expect(decision.run.nextAttemptNo).toBe(2);
    expect(decision.run.lastError).toEqual(retryable);
    expect(decision.change.toHandOff).toEqual([decision.run]);
    expect(decision.attempt).toMatchObject({ outcome: "failed", errorCode: "SMTP_DOWN" });
    expect(decision.scheduleCompleted).toBe(false);
    expect(schedule.status).toBe("active");
    expect(schedule.version).toBe(version + 1);
  });

  it("uses the failed attempt's number for the backoff (attempt 2 waits 2–4 s)", () => {
    const { schedule, attempt, now } = atAttempt(2);
    const failedAt = new Date(now.getTime() + 500);

    const decision = schedule.finishAttempt(
      finish(attempt, { now: failedAt, outcome: failWith(retryable), random: 0 }),
    );

    if (decision.kind !== "finished") throw new Error("expected finished");
    expect(decision.retryAt).toEqual(new Date(failedAt.getTime() + 2000));
  });

  it("holds the retry while the schedule is paused: retrying, but not handed off", () => {
    const { schedule, attempt } = claimed("paused");

    const decision = schedule.finishAttempt(finish(attempt, { outcome: failWith(retryable) }));

    expect(decision).toMatchObject({ kind: "finished", runStatus: "retrying", held: true });
    if (decision.kind !== "finished") return;
    expect(decision.run.status).toBe("retrying");
    expect(decision.run.nextAttemptAt).not.toBeNull();
    expect(decision.change.toHandOff).toEqual([]);
    expect(schedule.status).toBe("paused");
  });

  it("cancels the run (USER_CANCELLED) when the schedule was cancelled, keeping the attempt (clarification 4)", () => {
    const { schedule, attempt } = claimed("cancelled");

    const decision = schedule.finishAttempt(finish(attempt, { outcome: failWith(retryable) }));

    expect(decision).toMatchObject({ kind: "finished", runStatus: "cancelled", retryAt: null });
    if (decision.kind !== "finished") return;
    expect(decision.run).toMatchObject({
      status: "cancelled",
      cancelReason: "USER_CANCELLED",
      nextAttemptAt: null,
    });
    expect(decision.run.lastError).toEqual(retryable);
    expect(decision.change.updatedRuns).toEqual([decision.run]);
    expect(decision.change.finishedAttempts).toEqual([decision.attempt]);
    expect(decision.change.toHandOff).toEqual([]);
    expect(schedule.status).toBe("cancelled");
    expect(schedule.liveRuns).toEqual([]);
  });

  it("gives a retry's attempt the run's planned retry time as its due time", () => {
    const { attempt, now } = atAttempt(2);

    // atAttempt delivers each retry 10 ms after its planned time.
    expect(attempt.attemptNo).toBe(2);
    expect(attempt.dueAt).toEqual(new Date(now.getTime() - 10));
    expect(attempt.lagMs).toBe(10);
  });
});

// ---- T065: recurring schedules (US3) ------------------------------------------------------------

const at = (iso: string) => new Date(`2026-12-04T${iso}Z`);
const skipPolicy: ExecutionPolicy = Object.freeze({ ...policy, misfirePolicy: "skip" });

/** An every-minute schedule whose first run (`run-0`) is due at 09:59, as loaded. */
function everyMinute(status: ScheduleStatus = "active") {
  const { schedule, change } = Schedule.create({
    id: "sch-cron",
    runId: "run-0",
    payload: TaskPayload.of("FILE_READ", { path: "a.csv" }, { maxImportFiles: 20 }),
    timing: Timing.cron("* * * * *", "UTC"),
    settings: ExecutionSettings.of(3, 15_000),
    idempotency: null,
    source: null,
    originCorrelationId: "corr-origin",
    firstDueAt: at("09:59:00.000"),
    now: at("09:58:30.000"),
  });
  return Schedule.rehydrate(
    { ...schedule.snapshot(), status },
    change.newRuns.map((run) => TaskRun.rehydrate(run.snapshot())),
  );
}

const cronBegin = (overrides: Partial<BeginAttemptInput> = {}): BeginAttemptInput =>
  begin({
    runId: "run-0",
    deliveryDueAt: at("09:59:00.000"),
    now: at("09:59:00.100"),
    next: { at: at("10:00:00.000"), runId: "run-1" },
    ...overrides,
  });

/** run-0 claimed at 09:59 (still running), and run-1 (10:00) pending, materialised by that claim. */
function withRunning() {
  const schedule = everyMinute();
  const decision = schedule.beginAttempt(cronBegin());
  if (decision.kind !== "claimed") throw new Error(`expected a claim, got ${decision.kind}`);
  return { schedule: reloaded(schedule), attempt: decision.attempt };
}

/**
 * run-0 failed retryably (retry planned for 09:59:02.000) and run-1 (10:00) is running now; the
 * next occurrence run-2 (10:01) is pending.
 */
function retryWhileAnotherRuns() {
  const { schedule: first, attempt } = withRunning();
  const failed = first.finishAttempt(
    finish(attempt, { now: at("09:59:00.500"), outcome: failWith(retryable), random: 0.5 }),
  );
  if (failed.kind !== "finished" || !failed.retryAt) throw new Error("expected a planned retry");
  const second = reloaded(first);
  const claim = second.beginAttempt(
    cronBegin({
      runId: "run-1",
      deliveryDueAt: at("10:00:00.000"),
      now: at("10:00:00.100"),
      next: { at: at("10:01:00.000"), runId: "run-2" },
    }),
  );
  if (claim.kind !== "claimed") throw new Error(`expected run-1 to be claimed, got ${claim.kind}`);
  return { schedule: reloaded(second), retryAt: failed.retryAt };
}

const statusesOf = (schedule: Schedule) =>
  Object.fromEntries(schedule.liveRuns.map((run) => [run.id, run.status]));

describe("Schedule.beginAttempt: recurring claim and next-occurrence materialisation (rule 8, FR-013)", () => {
  it("claims attempt 1 and creates the next pending run in the same change, to be handed off", () => {
    const schedule = everyMinute();
    const version = schedule.version;

    const decision = schedule.beginAttempt(cronBegin());

    expect(decision.kind).toBe("claimed");
    if (decision.kind !== "claimed") return;
    expect(decision.next).toMatchObject({ id: "run-1", status: "pending", scheduledAt: at("10:00:00.000") });
    expect(decision.change.newRuns).toEqual([decision.next]);
    expect(decision.change.toHandOff).toEqual([decision.next]);
    expect(decision.change.updatedRuns).toEqual([decision.run]);
    expect(statusesOf(schedule)).toEqual({ "run-0": "running", "run-1": "pending" });
    expect(schedule.version).toBe(version + 1);
  });

  it("creates no new run when a live run already has the next time (FR-022 no-op)", () => {
    const schedule = Schedule.rehydrate(everyMinute().snapshot(), [
      ...everyMinute().liveRuns.map((run) => TaskRun.rehydrate(run.snapshot())),
      TaskRun.plan({
        id: "run-1",
        scheduleId: "sch-cron",
        scheduledAt: at("10:00:00.000"),
        now: at("09:58:30.000"),
      }),
    ]);

    const decision = schedule.beginAttempt(cronBegin({ next: { at: at("10:00:00.000"), runId: "run-dup" } }));

    expect(decision.kind).toBe("claimed");
    if (decision.kind !== "claimed") return;
    expect(decision.next).toBeNull();
    expect(decision.change.newRuns).toEqual([]);
    expect(decision.change.toHandOff).toEqual([]);
  });

  it("does not materialise on a retry's claim (attempt > 1)", () => {
    const { schedule: first, attempt } = withRunning();
    const failed = first.finishAttempt(
      finish(attempt, { now: at("09:59:00.500"), outcome: failWith(retryable) }),
    );
    if (failed.kind !== "finished" || !failed.retryAt) throw new Error("expected a retry");
    const schedule = reloaded(first);

    const decision = schedule.beginAttempt(
      cronBegin({
        attempt: 2,
        deliveryDueAt: failed.retryAt,
        now: failed.retryAt,
        next: { at: at("10:00:00.000"), runId: "run-x" },
      }),
    );

    expect(decision.kind).toBe("claimed");
    if (decision.kind !== "claimed") return;
    expect(decision.next).toBeNull();
    expect(decision.change.newRuns).toEqual([]);
  });

  it("refuses a second delivery of the claimed occurrence, so the next run is created once", () => {
    const { schedule } = withRunning();

    const decision = schedule.beginAttempt(
      cronBegin({ next: { at: at("10:00:00.000"), runId: "run-again" } }),
    );

    expect(decision).toMatchObject({ kind: "skip", reason: "run_not_open" });
    expect(schedule.liveRuns.map((run) => run.id).sort()).toEqual(["run-0", "run-1"]);
  });
});

describe("Schedule.beginAttempt: overlap (rules 5 and 6, FR-009)", () => {
  it("rule 5: skips a new occurrence while another run is running (OVERLAP_SKIPPED) and plans the next one", () => {
    const { schedule } = withRunning();

    const decision = schedule.beginAttempt(
      cronBegin({
        runId: "run-1",
        deliveryDueAt: at("10:00:00.000"),
        now: at("10:00:00.100"),
        next: { at: at("10:01:00.000"), runId: "run-2" },
      }),
    );

    expect(decision).toMatchObject({ kind: "cancelled", reason: "OVERLAP_SKIPPED" });
    if (decision.kind !== "cancelled") return;
    const cancelled = decision.change.updatedRuns[0];
    expect(cancelled).toMatchObject({
      id: "run-1",
      status: "cancelled",
      cancelReason: "OVERLAP_SKIPPED",
      attemptCount: 0,
    });
    expect(decision.change.newAttempts).toEqual([]);
    expect(decision.next).toMatchObject({ id: "run-2", status: "pending", scheduledAt: at("10:01:00.000") });
    expect(decision.change.newRuns).toEqual([decision.next]);
    expect(decision.change.toHandOff).toEqual([decision.next]);
    expect(statusesOf(schedule)).toEqual({ "run-0": "running", "run-2": "pending" });
  });

  it("rule 6: postpones a retry while another run is running, keeping its attempt count", () => {
    const { schedule, retryAt } = retryWhileAnotherRuns();
    const now = at("10:00:00.500");

    const decision = schedule.beginAttempt(
      cronBegin({
        attempt: 2,
        deliveryDueAt: retryAt,
        now,
        random: 0.5,
        next: { at: at("10:01:00.000"), runId: "run-x" },
      }),
    );

    // backoff(attemptCount = 1) at base 2000, r = 0.5 → 1500 ms.
    const postponedTo = new Date(now.getTime() + 1500);
    expect(decision).toMatchObject({ kind: "postponed", at: postponedTo, runningRunId: "run-1" });
    if (decision.kind !== "postponed") return;
    const run = decision.change.updatedRuns[0];
    expect(run).toMatchObject({
      id: "run-0",
      status: "retrying",
      attemptCount: 1,
      nextAttemptAt: postponedTo,
    });
    expect(decision.change.toHandOff).toEqual([run]);
    expect(run?.nextAttemptNo).toBe(2);
    expect(decision.change.newRuns).toEqual([]);
    expect(decision.change.newAttempts).toEqual([]);
  });

  it("skips the delivery a postponement replaced (stale_delivery)", () => {
    const { schedule, retryAt } = retryWhileAnotherRuns();
    const postponed = schedule.beginAttempt(
      cronBegin({ attempt: 2, deliveryDueAt: retryAt, now: at("10:00:00.500") }),
    );
    expect(postponed.kind).toBe("postponed");
    const after = reloaded(schedule);

    const decision = after.beginAttempt(
      cronBegin({ attempt: 2, deliveryDueAt: retryAt, now: at("10:00:00.600") }),
    );

    expect(decision).toMatchObject({ kind: "skip", reason: "stale_delivery" });
  });

  it("does not count a retrying run as overlapping: the next occurrence is claimed", () => {
    const { schedule: first, attempt } = withRunning();
    first.finishAttempt(finish(attempt, { now: at("09:59:00.500"), outcome: failWith(retryable) }));
    const schedule = reloaded(first);

    const decision = schedule.beginAttempt(
      cronBegin({
        runId: "run-1",
        deliveryDueAt: at("10:00:00.000"),
        now: at("10:00:00.100"),
        next: { at: at("10:01:00.000"), runId: "run-2" },
      }),
    );

    expect(decision.kind).toBe("claimed");
  });

  it("checks overlap before misfire: a late, overlapping occurrence is OVERLAP_SKIPPED", () => {
    const { schedule } = withRunning();

    const decision = schedule.beginAttempt(
      cronBegin({
        runId: "run-1",
        deliveryDueAt: at("10:00:00.000"),
        now: at("10:05:00.000"),
        policy: skipPolicy,
        next: { at: at("10:06:00.000"), runId: "run-2" },
      }),
    );

    expect(decision).toMatchObject({ kind: "cancelled", reason: "OVERLAP_SKIPPED" });
  });

  it("keeps I1: never two running runs", () => {
    const { schedule } = withRunning();
    schedule.beginAttempt(
      cronBegin({
        runId: "run-1",
        deliveryDueAt: at("10:00:00.000"),
        now: at("10:00:00.100"),
        next: { at: at("10:01:00.000"), runId: "run-2" },
      }),
    );

    expect(schedule.liveRuns.filter((run) => run.isRunning)).toHaveLength(1);
  });
});

describe("Schedule.beginAttempt: misfire (rule 7, FR-010)", () => {
  const late = at("09:59:00.000").getTime() + 61_000; // 61 s after the planned time; threshold 60 s

  it("skip policy: cancels a late first attempt (MISFIRE_SKIPPED) and plans the next occurrence", () => {
    const schedule = everyMinute();

    const decision = schedule.beginAttempt(
      cronBegin({
        now: new Date(late),
        policy: skipPolicy,
        next: { at: at("10:01:00.000"), runId: "run-1" },
      }),
    );

    expect(decision).toMatchObject({ kind: "cancelled", reason: "MISFIRE_SKIPPED" });
    if (decision.kind !== "cancelled") return;
    expect(decision.change.updatedRuns[0]).toMatchObject({
      id: "run-0",
      status: "cancelled",
      cancelReason: "MISFIRE_SKIPPED",
    });
    expect(decision.next).toMatchObject({ id: "run-1", scheduledAt: at("10:01:00.000") });
    expect(decision.change.newAttempts).toEqual([]);
    expect(statusesOf(schedule)).toEqual({ "run-1": "pending" });
  });

  it("fire_once policy: executes the late first attempt once", () => {
    const schedule = everyMinute();

    const decision = schedule.beginAttempt(
      cronBegin({ now: new Date(late), next: { at: at("10:01:00.000"), runId: "run-1" } }),
    );

    expect(decision.kind).toBe("claimed");
    if (decision.kind !== "claimed") return;
    expect(decision.attempt.lagMs).toBe(61_000);
  });

  it("executes a first attempt that is late but within the threshold", () => {
    const schedule = everyMinute();

    const decision = schedule.beginAttempt(
      cronBegin({
        now: at("09:59:30.000"),
        policy: skipPolicy,
        next: { at: at("10:00:00.000"), runId: "run-1" },
      }),
    );

    expect(decision.kind).toBe("claimed");
  });

  it("never misfire-skips a one-off", () => {
    const { schedule } = oneOff();

    const decision = schedule.beginAttempt(
      begin({ now: new Date(due.getTime() + 7_200_000), policy: skipPolicy }),
    );

    expect(decision.kind).toBe("claimed");
  });

  it("never misfire-skips a retry", () => {
    const { schedule: first, attempt } = withRunning();
    const failed = first.finishAttempt(
      finish(attempt, { now: at("09:59:00.500"), outcome: failWith(retryable) }),
    );
    if (failed.kind !== "finished" || !failed.retryAt) throw new Error("expected a retry");
    const schedule = reloaded(first);

    const decision = schedule.beginAttempt(
      cronBegin({
        attempt: 2,
        deliveryDueAt: failed.retryAt,
        now: new Date(failed.retryAt.getTime() + 600_000),
        policy: skipPolicy,
      }),
    );

    expect(decision.kind).toBe("claimed");
  });
});

describe("Schedule.ensureNextOccurrence (resync repair, FR-028)", () => {
  const next = { at: at("10:30:00.000"), runId: "run-repair" };

  it("creates a pending run at next.at for an active cron schedule that has none (I7)", () => {
    const { schedule: running } = withRunning();
    // Lose run-1 (e.g. deleted by hand): only the running run-0 is left.
    const schedule = Schedule.rehydrate(
      running.snapshot(),
      running.liveRuns.filter((run) => run.isRunning).map((run) => TaskRun.rehydrate(run.snapshot())),
    );
    const version = schedule.version;

    const change = schedule.ensureNextOccurrence({ now: at("10:20:00.000"), next });

    expect(change.newRuns).toHaveLength(1);
    expect(change.newRuns[0]).toMatchObject({ id: "run-repair", status: "pending", scheduledAt: next.at });
    expect(change.toHandOff).toEqual(change.newRuns);
    expect(schedule.version).toBe(version + 1);
    expect(schedule.liveRuns.filter((run) => run.status === "pending")).toHaveLength(1);
  });

  it("changes nothing when a pending run exists (I2)", () => {
    const schedule = everyMinute();

    expect(ScheduleChange.isEmpty(schedule.ensureNextOccurrence({ now: at("09:58:40.000"), next }))).toBe(
      true,
    );
  });

  it.each<ScheduleStatus>(["paused", "cancelled", "completed"])(
    "changes nothing for a %s schedule",
    (status) => {
      const schedule = Schedule.rehydrate({ ...everyMinute().snapshot(), status }, []);

      expect(ScheduleChange.isEmpty(schedule.ensureNextOccurrence({ now: at("10:20:00.000"), next }))).toBe(
        true,
      );
    },
  );

  it("changes nothing for a one-off schedule", () => {
    const schedule = Schedule.rehydrate(oneOff().schedule.snapshot(), []);

    expect(ScheduleChange.isEmpty(schedule.ensureNextOccurrence({ now: at("10:20:00.000"), next }))).toBe(
      true,
    );
  });
});

describe("Invariants I2 and I7 across claims and skips", () => {
  it("an active cron schedule keeps exactly one pending run after a claim, an overlap skip and a misfire skip", () => {
    const { schedule } = withRunning(); // after a claim
    expect(schedule.liveRuns.filter((run) => run.status === "pending")).toHaveLength(1);

    schedule.beginAttempt(
      cronBegin({
        runId: "run-1",
        deliveryDueAt: at("10:00:00.000"),
        now: at("10:00:00.100"),
        next: { at: at("10:01:00.000"), runId: "run-2" },
      }),
    ); // overlap skip
    expect(schedule.liveRuns.filter((run) => run.status === "pending").map((run) => run.id)).toEqual([
      "run-2",
    ]);

    const misfired = everyMinute();
    misfired.beginAttempt(
      cronBegin({
        now: at("10:30:00.000"),
        policy: skipPolicy,
        next: { at: at("10:31:00.000"), runId: "run-9" },
      }),
    );
    expect(misfired.liveRuns.filter((run) => run.status === "pending").map((run) => run.id)).toEqual([
      "run-9",
    ]);
  });
});

// ---- T073: stalled recovery (US4) -----------------------------------------------------------------

describe("Schedule.recoverStalled (FR-025)", () => {
  const recoveredAt = new Date("2026-12-04T11:05:00.000Z");
  const recover = (attempt: AttemptRecord, overrides: { random?: number; now?: Date } = {}) => ({
    attempt,
    now: overrides.now ?? recoveredAt,
    policy,
    random: overrides.random ?? 0.5,
  });

  it("ends the attempt as stalled with RUN_STALLED (retryable) and plans a retry", () => {
    const { schedule, attempt } = claimed();

    const decision = schedule.recoverStalled(recover(attempt));

    expect(decision).toMatchObject({ kind: "finished", runStatus: "retrying", held: false });
    if (decision.kind !== "finished") return;
    expect(decision.attempt).toMatchObject({
      outcome: "stalled",
      errorCode: "RUN_STALLED",
      finishedAt: recoveredAt,
    });
    expect(decision.run.lastError).toMatchObject({ code: "RUN_STALLED", retryable: true });
    // backoff(1) at base 2000, r = 0.5 → 1500 ms after the recovery.
    expect(decision.retryAt).toEqual(new Date(recoveredAt.getTime() + 1500));
    expect(decision.change.toHandOff).toEqual([decision.run]);
    expect(decision.change.finishedAttempts).toEqual([decision.attempt]);
  });

  it("fails the run when the stalled attempt was the last allowed one", () => {
    const { schedule, attempt } = atAttempt(3);

    const decision = schedule.recoverStalled(recover(attempt));

    expect(decision).toMatchObject({ kind: "finished", runStatus: "failed", scheduleCompleted: true });
    if (decision.kind !== "finished") return;
    expect(decision.run.lastError).toMatchObject({ code: "RUN_STALLED" });
    expect(decision.change.toHandOff).toEqual([]);
  });

  it("holds the retry while paused, and cancels it when the schedule was cancelled", () => {
    const paused = claimed("paused");
    expect(paused.schedule.recoverStalled(recover(paused.attempt))).toMatchObject({
      kind: "finished",
      runStatus: "retrying",
      held: true,
    });

    const cancelled = claimed("cancelled");
    const decision = cancelled.schedule.recoverStalled(recover(cancelled.attempt));
    expect(decision).toMatchObject({ kind: "finished", runStatus: "cancelled" });
    if (decision.kind !== "finished") return;
    expect(decision.run.cancelReason).toBe("USER_CANCELLED");
    expect(decision.change.toHandOff).toEqual([]);
  });

  it("is late, with an empty change, when the run already finished that attempt (FR-026)", () => {
    const { schedule, attempt } = claimed();
    const done = schedule.finishAttempt(finish(attempt));
    if (done.kind !== "finished") throw new Error("expected finished");
    const after = reloaded(schedule);
    const version = after.version;

    const decision = after.recoverStalled(recover(attempt));

    expect(decision.kind).toBe("late");
    expect(ScheduleChange.isEmpty(decision.change)).toBe(true);
    expect(after.version).toBe(version);
  });

  it("is late when the run already moved on to a later attempt", () => {
    const { schedule, attempt } = claimed();
    const failed = schedule.finishAttempt(finish(attempt, { outcome: failWith(retryable) }));
    if (failed.kind !== "finished" || !failed.retryAt) throw new Error("expected a planned retry");
    const retried = reloaded(schedule);
    const claim = retried.beginAttempt(
      begin({ attempt: 2, deliveryDueAt: failed.retryAt, now: failed.retryAt, attemptId: "att-2" }),
    );
    if (claim.kind !== "claimed") throw new Error("expected attempt 2 to be claimed");
    const current = reloaded(retried);

    expect(current.recoverStalled(recover(attempt)).kind).toBe("late");
  });

  it("is late when it is handed an attempt row that already ended", () => {
    const { schedule, attempt } = claimed();
    const ended = AttemptRecord.finish(attempt, {
      at: finishedAt,
      outcome: "failed",
      error: retryable,
    });

    expect(schedule.recoverStalled(recover(ended)).kind).toBe("late");
  });
});
