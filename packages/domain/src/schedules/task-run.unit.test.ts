// 002 T012 — TaskRun: plan, cancel, dueNow.
import { describe, expect, it } from "vitest";
import { InvalidStateTransitionError } from "./errors.js";
import { TaskRun, type TaskRunProps } from "./task-run.js";
import type { RunStatus } from "./task-type.js";

const t0 = new Date("2026-12-04T10:00:00.000Z");
const t1 = new Date("2026-12-04T11:00:00.000Z");
const due = new Date("2026-12-05T01:00:00.000Z");

const planned = () => TaskRun.plan({ id: "run-1", scheduleId: "sch-1", scheduledAt: due, now: t0 });

function withStatus(status: RunStatus): TaskRun {
  const props: TaskRunProps = {
    ...planned().snapshot(),
    status,
    nextAttemptAt: status === "pending" || status === "retrying" ? due : null,
    cancelReason: status === "cancelled" ? "USER_CANCELLED" : null,
  };
  return TaskRun.rehydrate(props);
}

describe("TaskRun", () => {
  it("plans a pending run due at its planned time", () => {
    expect(planned().snapshot()).toEqual({
      id: "run-1",
      scheduleId: "sch-1",
      scheduledAt: due,
      nextAttemptAt: due,
      status: "pending",
      attemptCount: 0,
      result: null,
      lastError: null,
      cancelReason: null,
      createdAt: t0,
      updatedAt: t0,
      version: 0,
    });
    expect(planned().isOpen).toBe(true);
    expect(planned().nextAttemptNo).toBe(1);
  });

  it("cancels an open run with a reason and clears its next attempt", () => {
    for (const status of ["pending", "retrying"] as const) {
      const run = withStatus(status);
      run.cancel("PAUSED", t1);

      expect(run.snapshot()).toMatchObject({
        status: "cancelled",
        cancelReason: "PAUSED",
        nextAttemptAt: null,
        scheduledAt: due,
        updatedAt: t1,
        version: 1,
      });
    }
  });

  it("makes an open run due now without moving its planned time", () => {
    const run = planned();
    run.dueNow(t1);

    expect(run.snapshot()).toMatchObject({
      nextAttemptAt: t1,
      scheduledAt: due,
      status: "pending",
      version: 1,
    });
  });

  it.each(["running", "success", "failed", "cancelled"] as const)(
    "refuses to cancel or reschedule a %s run",
    (status) => {
      const run = withStatus(status);

      expect(() => run.cancel("USER_CANCELLED", t1)).toThrow(InvalidStateTransitionError);
      expect(() => run.dueNow(t1)).toThrow(InvalidStateTransitionError);
      expect(run.version).toBe(0);
    },
  );

  it("rehydrates without sharing state with the caller", () => {
    const props = planned().snapshot();
    const run = TaskRun.rehydrate(props);
    run.cancel("USER_CANCELLED", t1);

    expect(props.status).toBe("pending");
  });
});

// ---- 003 T006: the execution transitions (data-model §1.1) ------------------------------------------

const t2 = new Date("2026-12-05T01:00:05.000Z");
const retryAt = new Date("2026-12-05T01:00:09.000Z");
const boom = { code: "E_TEST", message: "failed", retryable: true };

function running(attemptCount = 1): TaskRun {
  return TaskRun.rehydrate({ ...withStatus("running").snapshot(), attemptCount, nextAttemptAt: null });
}

function retrying(attemptCount = 1): TaskRun {
  return TaskRun.rehydrate({
    ...withStatus("retrying").snapshot(),
    attemptCount,
    nextAttemptAt: retryAt,
    lastError: boom,
  });
}

/** I5: nextAttemptAt is set if and only if the run is pending or retrying. */
function expectI5(run: TaskRun): void {
  expect(run.nextAttemptAt !== null).toBe(run.status === "pending" || run.status === "retrying");
}

describe("TaskRun execution transitions (003)", () => {
  it("starts a pending run as attempt 1", () => {
    const run = planned();
    run.start(1, t2);

    expect(run.snapshot()).toMatchObject({
      status: "running",
      attemptCount: 1,
      nextAttemptAt: null,
      version: 1,
    });
    expect(run.snapshot().updatedAt).toEqual(t2);
    expect(run.isRunning).toBe(true);
    expect(run.isLive).toBe(true);
    expect(run.isOpen).toBe(false);
    expectI5(run);
  });

  it("starts a retrying run as its next attempt", () => {
    const run = retrying(2);
    run.start(3, t2);

    expect(run.snapshot()).toMatchObject({ status: "running", attemptCount: 3, nextAttemptAt: null });
    expect(run.lastError).toEqual(boom);
  });

  it("keeps the version it was loaded with while it changes (the repository's write guard)", () => {
    const run = retrying(2);
    const loaded = run.version;
    run.start(3, t2);
    run.fail(boom, t2);

    expect(run.version).toBe(loaded + 2);
    expect(run.loadedVersion).toBe(loaded);
    expect(planned().loadedVersion).toBe(0);
  });

  it("refuses to start with an attempt number other than the next one", () => {
    expect(() => planned().start(2, t2)).toThrow(InvalidStateTransitionError);
    expect(() => retrying(2).start(2, t2)).toThrow(InvalidStateTransitionError);
  });

  it("succeeds a running run with its result", () => {
    const run = running();
    run.succeed({ ok: true }, t2);

    expect(run.snapshot()).toMatchObject({ status: "success", result: { ok: true }, nextAttemptAt: null });
    expect(run.isLive).toBe(false);
    expectI5(run);
  });

  it("schedules a retry: retrying, with the error and the planned time", () => {
    const run = running(1);
    run.scheduleRetry(boom, retryAt, t2);

    expect(run.snapshot()).toMatchObject({
      status: "retrying",
      attemptCount: 1,
      lastError: boom,
      nextAttemptAt: retryAt,
    });
    expect(run.isOpen).toBe(true);
    expectI5(run);
  });

  it("fails a running run with its last error", () => {
    const run = running(3);
    run.fail({ ...boom, retryable: false }, t2);

    expect(run.snapshot()).toMatchObject({ status: "failed", lastError: { ...boom, retryable: false } });
    expectI5(run);
  });

  it("postpones a retrying run without changing its attempt count", () => {
    const run = retrying(2);
    const later = new Date(retryAt.getTime() + 4000);
    run.postpone(later, t2);

    expect(run.snapshot()).toMatchObject({
      status: "retrying",
      attemptCount: 2,
      nextAttemptAt: later,
      version: 1,
    });
  });

  const refusals: [string, (run: TaskRun) => void, readonly RunStatus[]][] = [
    ["start", (run) => run.start(run.attemptCount + 1, t2), ["running", "success", "failed", "cancelled"]],
    ["succeed", (run) => run.succeed(null, t2), ["pending", "retrying", "success", "failed", "cancelled"]],
    [
      "scheduleRetry",
      (run) => run.scheduleRetry(boom, retryAt, t2),
      ["pending", "retrying", "success", "failed", "cancelled"],
    ],
    ["fail", (run) => run.fail(boom, t2), ["pending", "retrying", "success", "failed", "cancelled"]],
    [
      "postpone",
      (run) => run.postpone(retryAt, t2),
      ["pending", "running", "success", "failed", "cancelled"],
    ],
  ];

  for (const [action, act, refusedFrom] of refusals) {
    it.each(refusedFrom)(`refuses ${action} from %s and changes nothing`, (status) => {
      const run = withStatus(status);
      const before = run.snapshot();

      expect(() => act(run)).toThrow(InvalidStateTransitionError);
      expect(run.snapshot()).toEqual(before);
    });
  }

  it("reports isLive for pending, retrying and running only", () => {
    const live = (["pending", "retrying", "running"] as const).map((s) => withStatus(s).isLive);
    const dead = (["success", "failed", "cancelled"] as const).map((s) => withStatus(s).isLive);

    expect(live).toEqual([true, true, true]);
    expect(dead).toEqual([false, false, false]);
  });
});
