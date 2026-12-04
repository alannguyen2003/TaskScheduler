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
