import { describe, expect, it } from "vitest";
import { CORRELATION_ID_HEADER, CORRELATION_ID_PATTERN } from "./correlation.js";

describe("correlation id contract", () => {
  it("names the header X-Correlation-Id", () => {
    expect(CORRELATION_ID_HEADER).toBe("X-Correlation-Id");
  });

  it.each(["0193a3f2-6c1e-7a4b-9f00-1c2d3e4f5a6b", "demo-123", "a.b_c-D", "x".repeat(128)])(
    "accepts %s",
    (value) => {
      expect(CORRELATION_ID_PATTERN.test(value)).toBe(true);
    },
  );

  it.each([
    ["empty", ""],
    ["a tab", "bad\tvalue"],
    ["a newline", "bad\nvalue"],
    ["a space", "bad value"],
    ["129 characters", "x".repeat(129)],
  ])("rejects a value with %s", (_label, value) => {
    expect(CORRELATION_ID_PATTERN.test(value)).toBe(false);
  });
});
