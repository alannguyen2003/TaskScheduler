// 005 T029 — PreviewCron with FakeClock and stubs; parity with CreateSchedule (SC-006).
import { InvalidCronExpressionError } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../../testing/fake-clock.js";
import { createScheduleTestKit, TEST_SCHEDULE_DEFAULTS } from "../../testing/schedule-test-kit.js";
import { StubCronCalculator, type StubCronEntry } from "../../testing/stub-cron-calculator.js";
import { StubCronDescriber } from "../../testing/stub-cron-describer.js";
import { CreateSchedule } from "./create-schedule.js";
import { PreviewCron } from "./preview-cron.js";

const NOW = "2026-12-06T10:00:00.000Z";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** "The next multiple of `step` after `after`" — enough for the stub to answer any instant. */
const every =
  (step: number, offset = 0) =>
  (after: Date) =>
    new Date(Math.floor((after.getTime() - offset) / step) * step + step + offset);

function setup(entries: StubCronEntry[] = []) {
  const clock = new FakeClock(NOW);
  const cron = new StubCronCalculator(entries);
  const describer = new StubCronDescriber();
  const preview = new PreviewCron({ cron, describer, clock }, { defaultTimezone: "Asia/Ho_Chi_Minh" });
  return { clock, cron, describer, preview };
}

describe("PreviewCron", () => {
  it("answers `count` strictly increasing occurrences, the first after now, and a description", () => {
    const { preview } = setup([{ expr: "0 * * * *", timezone: "UTC", next: every(HOUR) }]);

    const result = preview.execute({ cronExpr: " 0 * * * * ", timezone: "UTC", count: 5 });

    expect(result.cronExpr).toBe("0 * * * *");
    expect(result.timezone).toBe("UTC");
    expect(result.description).toBe("described: 0 * * * *");
    expect(result.occurrences.map((date) => date.toISOString())).toEqual([
      "2026-12-06T11:00:00.000Z",
      "2026-12-06T12:00:00.000Z",
      "2026-12-06T13:00:00.000Z",
      "2026-12-06T14:00:00.000Z",
      "2026-12-06T15:00:00.000Z",
    ]);
  });

  it("uses the default timezone when none is given", () => {
    const { preview } = setup([{ expr: "0 8 * * *", timezone: "Asia/Ho_Chi_Minh", next: every(DAY, HOUR) }]);

    const result = preview.execute({ cronExpr: "0 8 * * *", count: 1 });

    expect(result.timezone).toBe("Asia/Ho_Chi_Minh");
    expect(result.occurrences).toHaveLength(1);
  });

  it("throws InvalidCronExpressionError with the same details as SubmitSchedule", () => {
    const { preview } = setup([
      { expr: "61 * * * *", timezone: "UTC", problem: "syntax" },
      { expr: "0 0 31 2 *", timezone: "UTC", problem: "no_future_occurrence" },
      { expr: "0 8 * * *", timezone: "Mars/X", problem: "timezone" },
    ]);

    for (const [cronExpr, timezone, message] of [
      ["61 * * * *", "UTC", "syntax"],
      ["0 0 31 2 *", "UTC", "no future occurrence"],
      ["0 8 * * *", "Mars/X", "syntax"],
    ] as const) {
      const error = (() => {
        try {
          preview.execute({ cronExpr, timezone, count: 5 });
        } catch (caught) {
          return caught;
        }
        return undefined;
      })();
      expect(error).toBeInstanceOf(InvalidCronExpressionError);
      expect(error).toMatchObject({
        code: "INVALID_CRON_EXPRESSION",
        details: [{ path: "cronExpr", message }],
      });
    }
  });

  it("refuses a field count other than 5 as syntax", () => {
    const { preview } = setup();

    expect(() => preview.execute({ cronExpr: "0 8 * *", timezone: "UTC", count: 5 })).toThrow(
      InvalidCronExpressionError,
    );
  });

  it("answers 'no future occurrence' when the calculator runs out before `count`", () => {
    const last = new Date("2027-01-01T00:00:00.000Z");
    const { preview } = setup([
      { expr: "0 0 1 1 *", timezone: "UTC", next: (after) => (after < last ? last : null) },
    ]);

    expect(() => preview.execute({ cronExpr: "0 0 1 1 *", timezone: "UTC", count: 3 })).toThrow(
      expect.objectContaining({ details: [{ path: "cronExpr", message: "no future occurrence" }] }) as Error,
    );
  });
});

// SC-006: the preview's first time is the nextRunAt CreateSchedule assigns at the same instant.
describe("PreviewCron parity with CreateSchedule (data-model §2.1)", () => {
  const FIXTURES: { expr: string; timezone: string; next: (after: Date) => Date }[] = [
    { expr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh", next: every(DAY, HOUR) },
    { expr: "*/15 * * * *", timezone: "UTC", next: every(15 * 60_000) },
    { expr: "0 0 1 * *", timezone: "Asia/Ho_Chi_Minh", next: every(30 * DAY) },
    { expr: "0 0 29 2 *", timezone: "UTC", next: every(4 * 365 * DAY) },
    { expr: "30 2 * * *", timezone: "Europe/Berlin", next: every(DAY, HOUR / 2) },
    { expr: "0 9 * * MON", timezone: "America/New_York", next: every(7 * DAY, 14 * HOUR) },
  ];

  for (const fixture of FIXTURES) {
    it(`${fixture.expr} in ${fixture.timezone}`, async () => {
      const kit = createScheduleTestKit({ now: NOW, defaults: TEST_SCHEDULE_DEFAULTS });
      kit.cron.define({ expr: fixture.expr, timezone: fixture.timezone, next: fixture.next });
      const preview = new PreviewCron(
        { cron: kit.cron, describer: new StubCronDescriber(), clock: kit.clock },
        { defaultTimezone: TEST_SCHEDULE_DEFAULTS.timezone },
      );

      const previewed = preview.execute({ cronExpr: fixture.expr, timezone: fixture.timezone, count: 5 });
      const created = await new CreateSchedule(kit.deps, kit.options).execute({
        rawRequest: {},
        parseDraft: () => ({
          type: "FILE_READ",
          payload: { path: "a.csv", encoding: "utf8", previewChars: 500 },
          timing: { cronExpr: fixture.expr, timezone: fixture.timezone },
        }),
      });

      expect(created.schedule.nextRunAt?.toISOString()).toBe(previewed.occurrences[0]?.toISOString());
    });
  }
});
