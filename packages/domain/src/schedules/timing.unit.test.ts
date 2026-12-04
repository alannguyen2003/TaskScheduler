// 002 T009 — Timing value object.
import { describe, expect, it } from "vitest";
import { InvalidCronExpressionError, InvalidPayloadError } from "./errors.js";
import { Timing } from "./timing.js";

describe("Timing", () => {
  it("builds a one-off timing with a defensive copy of the date", () => {
    const at = new Date("2026-12-31T01:00:00.000Z");
    const timing = Timing.once(at);
    at.setUTCFullYear(2000);

    expect(timing).toEqual({ kind: "once", at: new Date("2026-12-31T01:00:00.000Z") });
  });

  it("refuses an invalid date", () => {
    expect(() => Timing.once(new Date("nope"))).toThrow(InvalidPayloadError);
  });

  it("builds a cron timing with the expression trimmed", () => {
    expect(Timing.cron("  0 8 * * 1-5 ", "Asia/Ho_Chi_Minh")).toEqual({
      kind: "cron",
      expr: "0 8 * * 1-5",
      timezone: "Asia/Ho_Chi_Minh",
    });
  });

  it("requires exactly five fields", () => {
    for (const bad of ["", "   ", "0 8 * *", "0 0 8 * * 1", "0 0 8 * * 1 2026"]) {
      expect(() => Timing.cron(bad, "UTC")).toThrow(InvalidCronExpressionError);
    }
  });

  it("requires a timezone", () => {
    expect(() => Timing.cron("0 8 * * *", " ")).toThrow(InvalidPayloadError);
  });
});
