// 005 T030 — R2 spike: cronstrue 3's wording for the data-model §2.1 rules, pinned (data-model §2.3).
import { describe, expect, it } from "vitest";
import { CronstrueDescriber } from "./cronstrue-describer.js";

const describer = new CronstrueDescriber();

describe("CronstrueDescriber", () => {
  it.each([
    ["0 8 * * 1-5", "At 08:00, Monday through Friday"],
    ["*/15 * * * *", "Every 15 minutes"],
    ["0 0 1 * *", "At 00:00, on day 1 of the month"],
    ["0 0 29 2 *", "At 00:00, on day 29 of the month, only in February"],
    ["30 2 * * *", "At 02:30"],
    ["0 9 * * MON", "At 09:00, only on Monday"],
    ["*/2 * * * *", "Every 2 minutes"],
  ])("describes %s as %j", (expr, expected) => {
    expect(describer.describe(expr)).toBe(expected);
  });

  it("returns the trimmed expression for input it cannot describe", () => {
    expect(describer.describe("  not a cron  ")).toBe("not a cron");
    expect(describer.describe("")).toBe("");
  });
});
