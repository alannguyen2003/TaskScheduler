import type { CronCalculator, CronProblem } from "../ports/cron-calculator.js";
import type { TestApi } from "./test-api.js";

export interface CronFixture {
  readonly name: string;
  readonly expr: string;
  readonly timezone: string;
  readonly after: Date;
  /** The expected `check` result. */
  readonly problem: CronProblem | null;
  /** The expected `nextAfter` result (always `null` when `problem` is set). */
  readonly next: Date | null;
}

const at = (iso: string) => new Date(iso);

/**
 * Cases every `CronCalculator` must answer identically (research R4). `StubCronCalculator` is
 * programmed from this table; the real adapter computes it. DST cases live in the adapter's own
 * unit tests, since the stub merely replays its table.
 */
export const CRON_FIXTURES: readonly CronFixture[] = [
  {
    name: "weekdays 08:00 in Vietnam, asked on a Saturday → Monday 01:00Z",
    expr: "0 8 * * 1-5",
    timezone: "Asia/Ho_Chi_Minh",
    after: at("2026-12-05T10:00:00.000Z"),
    problem: null,
    next: at("2026-12-07T01:00:00.000Z"),
  },
  {
    name: "every 15 minutes in UTC",
    expr: "*/15 * * * *",
    timezone: "UTC",
    after: at("2026-12-04T10:07:00.000Z"),
    problem: null,
    next: at("2026-12-04T10:15:00.000Z"),
  },
  {
    name: "strictly after: an occurrence equal to `after` is skipped",
    expr: "0 10 * * *",
    timezone: "UTC",
    after: at("2026-12-04T10:00:00.000Z"),
    problem: null,
    next: at("2026-12-05T10:00:00.000Z"),
  },
  {
    name: "09:00 in New York in winter (UTC-5)",
    expr: "0 9 * * *",
    timezone: "America/New_York",
    after: at("2026-12-04T15:00:00.000Z"),
    problem: null,
    next: at("2026-12-05T14:00:00.000Z"),
  },
  {
    name: "a rare rule: 29 February",
    expr: "0 0 29 2 *",
    timezone: "UTC",
    after: at("2026-12-04T00:00:00.000Z"),
    problem: null,
    next: at("2028-02-29T00:00:00.000Z"),
  },
  {
    name: "30 February never fires",
    expr: "0 0 30 2 *",
    timezone: "UTC",
    after: at("2026-12-04T00:00:00.000Z"),
    problem: "no_future_occurrence",
    next: null,
  },
  {
    name: "minute out of range",
    expr: "61 * * * *",
    timezone: "UTC",
    after: at("2026-12-04T00:00:00.000Z"),
    problem: "syntax",
    next: null,
  },
  {
    name: "macros are refused",
    expr: "@daily",
    timezone: "UTC",
    after: at("2026-12-04T00:00:00.000Z"),
    problem: "syntax",
    next: null,
  },
  {
    name: "a seconds field is refused",
    expr: "0 0 8 * * *",
    timezone: "UTC",
    after: at("2026-12-04T00:00:00.000Z"),
    problem: "syntax",
    next: null,
  },
  {
    name: "an unknown timezone",
    expr: "0 8 * * *",
    timezone: "Mars/Olympus_Mons",
    after: at("2026-12-04T00:00:00.000Z"),
    problem: "timezone",
    next: null,
  },
];

export function describeCronCalculatorContract(
  t: TestApi,
  label: string,
  make: () => CronCalculator,
  fixtures: readonly CronFixture[] = CRON_FIXTURES,
): void {
  t.describe(`CronCalculator contract: ${label}`, () => {
    for (const fixture of fixtures) {
      t.it(fixture.name, () => {
        const calculator = make();

        t.expect(calculator.check(fixture.expr, fixture.timezone)).toBe(fixture.problem);
        t.expect(
          calculator.nextAfter(fixture.expr, fixture.timezone, fixture.after)?.toISOString() ?? null,
        ).toBe(fixture.next?.toISOString() ?? null);
      });
    }
  });
}
