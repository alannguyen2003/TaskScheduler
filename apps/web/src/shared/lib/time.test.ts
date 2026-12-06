// 005 T008 — research R13: every time names its zone; lag in ms and seconds.
import { describe, expect, it } from "vitest";
import { formatInstant, formatLag, localInputToIso, timezoneOptions, toLocalInputValue } from "./time";

describe("formatInstant", () => {
  const instant = "2026-12-07T01:00:00.000Z";

  it("names the zone", () => {
    expect(formatInstant(instant, "UTC")).toMatch(/UTC/);
  });

  it("honours a given zone", () => {
    expect(formatInstant(instant, "Asia/Ho_Chi_Minh")).toMatch(/8:00:00/);
    expect(formatInstant(instant, "UTC")).toMatch(/1:00:00/);
    expect(formatInstant(instant, "Asia/Ho_Chi_Minh")).not.toBe(formatInstant(instant, "UTC"));
  });
});

describe("formatLag", () => {
  it("shows milliseconds with a humanized form", () => {
    expect(formatLag(1250)).toBe("1 250 ms · 1.3 s");
    expect(formatLag(40)).toBe("40 ms · 0.0 s");
  });

  it("shows a dash for null", () => {
    expect(formatLag(null)).toBe("—");
  });
});

describe("datetime-local helpers", () => {
  it("round-trips a local value to an ISO instant", () => {
    const date = new Date(2026, 11, 6, 9, 30);
    const local = toLocalInputValue(date);

    expect(local).toBe("2026-12-06T09:30");
    expect(localInputToIso(local)).toBe(date.toISOString());
  });

  it("returns null for an unparsable value", () => {
    expect(localInputToIso("")).toBeNull();
    expect(localInputToIso("nonsense")).toBeNull();
  });
});

describe("timezoneOptions", () => {
  it("lists Asia/Ho_Chi_Minh first, once", () => {
    const zones = timezoneOptions();

    expect(zones[0]).toBe("Asia/Ho_Chi_Minh");
    expect(zones.filter((zone) => zone === "Asia/Ho_Chi_Minh")).toHaveLength(1);
    expect(zones).toContain("UTC");
  });
});
