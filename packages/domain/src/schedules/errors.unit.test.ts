// 002 T006 — domain errors: stable codes and envelope-shaped details (data-model §1.5).
import { describe, expect, it } from "vitest";
import { isDomainError } from "../errors/domain-error.js";
import {
  IdempotencyKeyConflictError,
  InvalidCronExpressionError,
  InvalidPayloadError,
  InvalidStateTransitionError,
  ScheduleInPastError,
  ScheduleNotFoundError,
  UnsupportedTaskTypeError,
} from "./errors.js";

describe("schedule domain errors", () => {
  it("InvalidPayloadError is a VALIDATION_ERROR carrying every violation", () => {
    const details = [
      { path: "payload.to[0]", message: "must be an email address" },
      { path: "payload.subject", message: "must not be empty" },
    ];
    const error = new InvalidPayloadError(details);

    expect(isDomainError(error)).toBe(true);
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.details).toEqual(details);
  });

  it("UnsupportedTaskTypeError names the type, clipped to 64 characters", () => {
    expect(new UnsupportedTaskTypeError("SMS").details).toEqual([{ path: "type", message: "SMS" }]);

    const long = "X".repeat(200);
    const [detail] = new UnsupportedTaskTypeError(long).details ?? [];
    expect(new UnsupportedTaskTypeError("SMS").code).toBe("UNSUPPORTED_TASK_TYPE");
    expect(detail?.message.startsWith("X".repeat(64))).toBe(true);
    expect(detail?.message.length).toBeLessThanOrEqual(65);
  });

  it("InvalidCronExpressionError reports why on path cronExpr", () => {
    expect(new InvalidCronExpressionError("syntax").details).toEqual([
      { path: "cronExpr", message: "syntax" },
    ]);
    const noFuture = new InvalidCronExpressionError("no future occurrence");
    expect(noFuture.code).toBe("INVALID_CRON_EXPRESSION");
    expect(noFuture.details).toEqual([{ path: "cronExpr", message: "no future occurrence" }]);
  });

  it("ScheduleInPastError names the validation moment", () => {
    const error = new ScheduleInPastError(new Date("2026-12-04T10:00:00.000Z"));

    expect(error.code).toBe("SCHEDULE_IN_PAST");
    expect(error.details).toEqual([
      { path: "scheduleAt", message: "must be after 2026-12-04T10:00:00.000Z" },
    ]);
  });

  it("ScheduleNotFoundError has no details", () => {
    const error = new ScheduleNotFoundError("0193a3f2-0000-7000-8000-000000000000");

    expect(error.code).toBe("SCHEDULE_NOT_FOUND");
    expect(error.details).toBeUndefined();
  });

  it("InvalidStateTransitionError names the current status and the action", () => {
    const error = new InvalidStateTransitionError("active", "resume");

    expect(error.code).toBe("INVALID_STATE_TRANSITION");
    expect(error.from).toBe("active");
    expect(error.action).toBe("resume");
    expect(error.details).toEqual([
      { path: "status", message: "active" },
      { path: "action", message: "resume" },
    ]);
  });

  it("IdempotencyKeyConflictError points at the key", () => {
    const error = new IdempotencyKeyConflictError();

    expect(error.code).toBe("IDEMPOTENCY_KEY_CONFLICT");
    expect(error.details).toEqual([
      { path: "idempotencyKey", message: "already used for a different request" },
    ]);
  });
});
