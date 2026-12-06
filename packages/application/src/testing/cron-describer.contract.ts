import type { CronDescriber } from "../ports/cron-describer.js";
import type { TestApi } from "./test-api.js";

/**
 * What every `CronDescriber` must do (005 contracts/ports.md). The exact wording is checked only
 * for the real adapter, in its own unit test.
 */
export function describeCronDescriberContract(t: TestApi, label: string, make: () => CronDescriber): void {
  t.describe(`CronDescriber contract: ${label}`, () => {
    t.it("describes a valid expression with a non-empty string", () => {
      const description = make().describe("0 8 * * 1-5");

      t.expect(typeof description).toBe("string");
      t.expect(description.length).toBeGreaterThanOrEqual(1);
    });

    t.it("never throws on garbage, and still answers a string", () => {
      const describer = make();
      for (const input of ["not a cron", "", "99 99 99 99 99", "@daily"]) {
        t.expect(typeof describer.describe(input)).toBe("string");
      }
    });

    t.it("ignores outer whitespace", () => {
      const describer = make();

      t.expect(describer.describe(" 0 8 * * 1-5 ")).toBe(describer.describe("0 8 * * 1-5"));
    });

    t.it("is deterministic", () => {
      t.expect(make().describe("*/15 * * * *")).toBe(make().describe("*/15 * * * *"));
    });
  });
}
