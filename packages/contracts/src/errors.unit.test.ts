import { describe, expect, it } from "vitest";
import { ErrorCode, ErrorEnvelopeSchema, FOUNDATION_ERROR_CODES } from "./errors.js";

const valid = {
  error: {
    code: "VALIDATION_ERROR",
    message: "Request payload is invalid",
    details: [{ path: "payload.to[0]", message: "Invalid email" }],
    correlationId: "0193a3f2-6c1e-7a4b-9f00-1c2d3e4f5a6b",
  },
};

describe("ErrorEnvelopeSchema", () => {
  it("accepts a valid envelope, with or without details", () => {
    expect(ErrorEnvelopeSchema.safeParse(valid).success).toBe(true);

    const { details: _omitted, ...withoutDetails } = valid.error;
    expect(ErrorEnvelopeSchema.safeParse({ error: withoutDetails }).success).toBe(true);
  });

  it("rejects a missing correlationId", () => {
    const { correlationId: _omitted, ...rest } = valid.error;

    expect(ErrorEnvelopeSchema.safeParse({ error: rest }).success).toBe(false);
  });

  it("rejects empty details (omit the field instead)", () => {
    expect(ErrorEnvelopeSchema.safeParse({ error: { ...valid.error, details: [] } }).success).toBe(false);
  });

  it("rejects unknown keys at both levels", () => {
    expect(ErrorEnvelopeSchema.safeParse({ ...valid, extra: 1 }).success).toBe(false);
    expect(ErrorEnvelopeSchema.safeParse({ error: { ...valid.error, stack: "at x" } }).success).toBe(false);
  });

  it("rejects an unknown code", () => {
    expect(ErrorEnvelopeSchema.safeParse({ error: { ...valid.error, code: "TEAPOT" } }).success).toBe(false);
  });
});

describe("ErrorCode", () => {
  it("has the five codes of feature 001, the six of feature 002 and the one of feature 004", () => {
    expect([...ErrorCode.options].sort()).toEqual(
      [
        ...FOUNDATION_ERROR_CODES,
        "UNSUPPORTED_TASK_TYPE",
        "INVALID_CRON_EXPRESSION",
        "SCHEDULE_IN_PAST",
        "SCHEDULE_NOT_FOUND",
        "INVALID_STATE_TRANSITION",
        "IDEMPOTENCY_KEY_CONFLICT",
        "UNSUPPORTED_FILE_TYPE",
      ].sort(),
    );
    expect([...FOUNDATION_ERROR_CODES].sort()).toEqual(
      ["INTERNAL_ERROR", "NOT_FOUND", "PAYLOAD_TOO_LARGE", "SERVICE_UNAVAILABLE", "VALIDATION_ERROR"].sort(),
    );
  });
});
