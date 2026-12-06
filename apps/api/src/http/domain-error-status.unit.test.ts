// 002 T035 — the error-status map and the contracts ErrorCode union stay complete (research R10).
import { ErrorCode, FOUNDATION_ERROR_CODES } from "@sta/contracts";
import {
  IdempotencyKeyConflictError,
  InvalidCronExpressionError,
  InvalidPayloadError,
  InvalidStateTransitionError,
  ScheduleInPastError,
  ScheduleNotFoundError,
  UnsupportedFileTypeError,
  UnsupportedTaskTypeError,
  UploadTooLargeError,
} from "@sta/domain";
import { describe, expect, it } from "vitest";
import { DOMAIN_ERROR_STATUS_MAP } from "./domain-error-status.js";

describe("DOMAIN_ERROR_STATUS_MAP", () => {
  it("only maps codes that the contracts ErrorCode union declares", () => {
    for (const code of Object.keys(DOMAIN_ERROR_STATUS_MAP)) {
      expect(ErrorCode.options, code).toContain(code);
    }
  });

  it("maps every code added after feature 001", () => {
    const added = ErrorCode.options.filter((code) => !FOUNDATION_ERROR_CODES.includes(code));
    expect(added.length).toBeGreaterThan(0);
    for (const code of added) expect(DOMAIN_ERROR_STATUS_MAP, code).toHaveProperty(code);
  });

  it("gives each 002 domain error the status of research R10", () => {
    const cases = [
      [new InvalidPayloadError([{ path: "payload", message: "x" }]), 400],
      [new UnsupportedTaskTypeError("SMS"), 400],
      [new InvalidCronExpressionError("syntax"), 400],
      [new ScheduleInPastError(new Date("2026-12-04T00:00:00.000Z")), 400],
      [new ScheduleNotFoundError("id"), 404],
      [new InvalidStateTransitionError("active", "resume"), 409],
      [new IdempotencyKeyConflictError(), 409],
    ] as const;

    for (const [error, status] of cases) expect(DOMAIN_ERROR_STATUS_MAP[error.code], error.code).toBe(status);
  });
});

describe("DOMAIN_ERROR_STATUS_MAP (004 uploads)", () => {
  it("UNSUPPORTED_FILE_TYPE → 415 and PAYLOAD_TOO_LARGE → 413", () => {
    expect(DOMAIN_ERROR_STATUS_MAP[new UnsupportedFileTypeError(0, "extension").code]).toBe(415);
    expect(DOMAIN_ERROR_STATUS_MAP[new UploadTooLargeError(0, 1024).code]).toBe(413);
  });
});
