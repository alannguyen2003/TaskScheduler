// 002 T008 — TaskType, idempotency value objects, ExecutionSettings.
import { describe, expect, it } from "vitest";
import { InvalidPayloadError } from "./errors.js";
import { ExecutionSettings } from "./execution-settings.js";
import { IdempotencyKey, RequestFingerprint, SourceName } from "./idempotency.js";
import { isOpenRunStatus, isTaskType } from "./task-type.js";

describe("TaskType", () => {
  it("accepts exactly the four task types", () => {
    for (const type of ["FILE_READ", "FILE_IMPORT", "FORM_FILL", "EMAIL"])
      expect(isTaskType(type)).toBe(true);
    for (const other of ["SMS", "email", "", 1, null]) expect(isTaskType(other)).toBe(false);
  });

  it("treats only pending and retrying runs as open", () => {
    expect(isOpenRunStatus("pending")).toBe(true);
    expect(isOpenRunStatus("retrying")).toBe(true);
    for (const status of ["running", "success", "failed", "cancelled"] as const) {
      expect(isOpenRunStatus(status)).toBe(false);
    }
  });
});

describe("IdempotencyKey and SourceName", () => {
  it("accept the allowed alphabet and lengths", () => {
    expect(IdempotencyKey.of("erp-1:order_42.v2")).toBe("erp-1:order_42.v2");
    expect(IdempotencyKey.of("k".repeat(128))).toHaveLength(128);
    expect(SourceName.of("erp")).toBe("erp");
    expect(SourceName.of("s".repeat(64))).toHaveLength(64);
  });

  it("refuse empty, too long or out-of-alphabet values", () => {
    for (const bad of ["", "k".repeat(129), "has space", "slash/", "ümlaut"]) {
      expect(() => IdempotencyKey.of(bad)).toThrow(InvalidPayloadError);
    }
    for (const bad of ["", "s".repeat(65), "a b"]) {
      expect(() => SourceName.of(bad)).toThrow(InvalidPayloadError);
    }
  });

  it("report the offending field path", () => {
    try {
      SourceName.of("a b");
    } catch (error) {
      expect((error as InvalidPayloadError).details?.[0]?.path).toBe("source");
    }
  });
});

describe("RequestFingerprint", () => {
  it("accepts a lowercase SHA-256 hex digest only", () => {
    expect(RequestFingerprint.of("a".repeat(64))).toHaveLength(64);
    expect(() => RequestFingerprint.of("A".repeat(64))).toThrow();
    expect(() => RequestFingerprint.of("a".repeat(63))).toThrow();
  });
});

describe("ExecutionSettings", () => {
  it("accepts the bounds", () => {
    expect(ExecutionSettings.of(1, 1000)).toEqual({ maxAttempts: 1, timeoutMs: 1000 });
    expect(ExecutionSettings.of(10, 300_000)).toEqual({ maxAttempts: 10, timeoutMs: 300_000 });
  });

  it("reports both violations at once", () => {
    try {
      ExecutionSettings.of(0, 300_001);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidPayloadError);
      expect((error as InvalidPayloadError).details?.map((detail) => detail.path)).toEqual([
        "maxAttempts",
        "timeoutMs",
      ]);
    }
  });

  it("refuses non-integers", () => {
    expect(() => ExecutionSettings.of(1.5, 1000)).toThrow(InvalidPayloadError);
  });
});
