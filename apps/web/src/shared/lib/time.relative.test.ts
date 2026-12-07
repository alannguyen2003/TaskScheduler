// 006 T005 — relative times (research R13) and the English Intl locale (FR-004).
import { describe, expect, it } from "vitest";
import { formatInstant, formatRelative } from "./time";

const NOW = new Date("2027-03-04T10:00:00Z");
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs).toISOString();
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("formatRelative", () => {
  it.each([
    [-30 * SEC, "just now"],
    [30 * SEC, "in less than a minute"],
    [-60 * SEC, "1 min ago"],
    [60 * SEC, "in 1 min"],
    [-5 * MIN, "5 min ago"],
    [5 * MIN, "in 5 min"],
    [59 * MIN, "in 59 min"],
    [-3 * HOUR, "3 h ago"],
    [DAY, "in 1 day"],
    [-2 * DAY, "2 days ago"],
    [29 * DAY, "in 29 days"],
  ])("%d ms from now reads %s", (offset, expected) => {
    expect(formatRelative(at(offset), NOW)).toBe(expected);
  });

  it("shows a short English date beyond 30 days", () => {
    expect(formatRelative(at(31 * DAY), NOW)).toBe("Apr 4, 2027");
  });
});

describe("formatInstant", () => {
  it("formats in English whatever the browser language", () => {
    expect(formatInstant("2027-03-04T10:00:00Z", "UTC")).toContain("Mar");
  });
});
