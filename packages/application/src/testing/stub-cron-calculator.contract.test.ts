import { describe, expect, it } from "vitest";
import { CRON_FIXTURES, describeCronCalculatorContract } from "./cron-calculator.contract.js";
import { StubCronCalculator } from "./stub-cron-calculator.js";

describeCronCalculatorContract(
  { describe, it, expect },
  "StubCronCalculator",
  () =>
    new StubCronCalculator(
      CRON_FIXTURES.map(({ expr, timezone, after, problem, next }) => ({
        expr,
        timezone,
        after,
        problem,
        next,
      })),
    ),
);

describe("StubCronCalculator", () => {
  it("throws for anything not programmed", () => {
    expect(() => new StubCronCalculator().check("0 8 * * *", "UTC")).toThrow(/nothing programmed/);
  });

  it("answers any `after` from a function", () => {
    const stub = new StubCronCalculator([
      { expr: "0 * * * *", timezone: "UTC", next: (after) => new Date(after.getTime() + 3_600_000) },
    ]);

    expect(stub.nextAfter("0 * * * *", "UTC", new Date("2026-12-04T10:00:00.000Z"))?.toISOString()).toBe(
      "2026-12-04T11:00:00.000Z",
    );
  });

  it("lets a later definition override an earlier one", () => {
    const stub = new StubCronCalculator([{ expr: "x", timezone: "UTC", problem: null }]);
    stub.define({ expr: "x", timezone: "UTC", problem: "syntax" });

    expect(stub.check("x", "UTC")).toBe("syntax");
  });
});
