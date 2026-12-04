// 002 T032 — cron evaluation details the shared table cannot cover: DST, three timezones
// (SC-003), field semantics and refused syntax (contracts/task-payloads.md §Cron).
import { describe, expect, it } from "vitest";
import { CronParserCalculator } from "./cron-parser-calculator.js";

const cron = new CronParserCalculator();
const next = (expr: string, timezone: string, after: string) =>
  cron.nextAfter(expr, timezone, new Date(after))?.toISOString() ?? null;

/** The next `count` occurrences, each strictly after the previous one. */
function series(expr: string, timezone: string, after: string, count: number): string[] {
  const out: string[] = [];
  let cursor = new Date(after);
  for (let i = 0; i < count; i += 1) {
    const occurrence = cron.nextAfter(expr, timezone, cursor);
    if (!occurrence) break;
    out.push(occurrence.toISOString());
    cursor = occurrence;
  }
  return out;
}

describe("CronParserCalculator — daylight saving time", () => {
  it("America/New_York: a local time skipped on 2026-03-08 does not fire that day", () => {
    expect(series("30 2 * * *", "America/New_York", "2026-03-07T12:00:00Z", 2)).toEqual([
      "2026-03-09T06:30:00.000Z", // 02:30 EDT on the 9th; nothing on the 8th
      "2026-03-10T06:30:00.000Z",
    ]);
  });

  it("America/New_York: a local time repeated on 2026-11-01 fires once", () => {
    expect(series("30 1 * * *", "America/New_York", "2026-10-31T12:00:00Z", 2)).toEqual([
      "2026-11-01T05:30:00.000Z", // 01:30 EDT, the first of the two 01:30s
      "2026-11-02T06:30:00.000Z", // 01:30 EST the next day
    ]);
  });

  it("Europe/Berlin: 02:00 on 2026-03-29 is skipped, and 02:30 on 2026-10-25 fires once", () => {
    expect(series("0 2 * * *", "Europe/Berlin", "2026-03-28T12:00:00Z", 2)).toEqual([
      "2026-03-30T00:00:00.000Z",
      "2026-03-31T00:00:00.000Z",
    ]);
    expect(series("30 2 * * *", "Europe/Berlin", "2026-10-24T12:00:00Z", 2)).toEqual([
      "2026-10-25T00:30:00.000Z",
      "2026-10-26T01:30:00.000Z",
    ]);
  });

  it("keeps hourly schedules running across a DST jump", () => {
    expect(series("0 * * * *", "America/New_York", "2026-03-08T05:30:00Z", 3)).toEqual([
      "2026-03-08T06:00:00.000Z", // 01:00 EST
      "2026-03-08T07:00:00.000Z", // 03:00 EDT (02:00 does not exist)
      "2026-03-08T08:00:00.000Z",
    ]);
  });
});

describe("CronParserCalculator — timezones (SC-003)", () => {
  it("evaluates the same rule in three timezones", () => {
    expect(next("0 8 * * 1-5", "Asia/Ho_Chi_Minh", "2026-12-05T10:00:00Z")).toBe("2026-12-07T01:00:00.000Z");
    expect(next("0 8 * * 1-5", "Europe/Berlin", "2026-12-05T10:00:00Z")).toBe("2026-12-07T07:00:00.000Z");
    expect(next("0 8 * * 1-5", "America/New_York", "2026-12-05T10:00:00Z")).toBe("2026-12-07T13:00:00.000Z");
    expect(next("0 8 * * 1-5", "America/New_York", "2026-07-03T13:00:00Z")).toBe("2026-07-06T12:00:00.000Z");
  });
});

describe("CronParserCalculator — field semantics", () => {
  it("fires when either day-of-month or day-of-week matches (Vixie OR)", () => {
    expect(series("0 9 13 * 5", "UTC", "2026-12-01T00:00:00Z", 3)).toEqual([
      "2026-12-04T09:00:00.000Z", // Friday
      "2026-12-11T09:00:00.000Z", // Friday
      "2026-12-13T09:00:00.000Z", // the 13th
    ]);
  });

  it("accepts 0 and 7 for Sunday, and names", () => {
    expect(next("0 9 * * 0", "UTC", "2026-12-01T00:00:00Z")).toBe("2026-12-06T09:00:00.000Z");
    expect(next("0 9 * * 7", "UTC", "2026-12-01T00:00:00Z")).toBe("2026-12-06T09:00:00.000Z");
    expect(next("0 9 * * SUN", "UTC", "2026-12-01T00:00:00Z")).toBe("2026-12-06T09:00:00.000Z");
    expect(next("0 9 * JAN MON", "UTC", "2026-12-01T00:00:00Z")).toBe("2027-01-04T09:00:00.000Z");
  });

  it("accepts lists, ranges and steps", () => {
    expect(cron.check("0,30 8-18/2 1-15 */3 MON-FRI", "UTC")).toBe(null);
  });

  it("trims surrounding whitespace", () => {
    expect(cron.check("  0 8 * * *  ", "UTC")).toBe(null);
  });
});

describe("CronParserCalculator — refused expressions", () => {
  it.each([
    "@daily",
    "@yearly",
    "0 9 L * *",
    "0 9 ? * *",
    "0 9 * * 1#2",
    "0 9 15W * *",
    "0 0 9 * * *",
    "0 9 * *",
    "",
  ])("refuses %j as syntax", (expr) => {
    expect(cron.check(expr, "UTC")).toBe("syntax");
    expect(cron.nextAfter(expr, "UTC", new Date("2026-12-01T00:00:00Z"))).toBe(null);
  });

  it("reports impossible dates as having no future occurrence", () => {
    expect(cron.check("0 0 30 2 *", "UTC")).toBe("no_future_occurrence");
    expect(cron.check("0 0 31 4 *", "UTC")).toBe("no_future_occurrence");
  });

  it("reports an unknown timezone, and never throws", () => {
    expect(cron.check("0 8 * * *", "Not/AZone")).toBe("timezone");
    expect(() => cron.check("garbage in", "")).not.toThrow();
  });

  it("returns an occurrence strictly after the given instant", () => {
    expect(next("0 10 * * *", "UTC", "2026-12-04T10:00:00.000Z")).toBe("2026-12-05T10:00:00.000Z");
    expect(next("0 10 * * *", "UTC", "2026-12-04T09:59:59.999Z")).toBe("2026-12-04T10:00:00.000Z");
  });
});
