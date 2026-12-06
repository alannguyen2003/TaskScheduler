import { InvalidCronExpressionError, Timing } from "@sta/domain";
import type { Clock } from "../../ports/clock.js";
import type { CronCalculator } from "../../ports/cron-calculator.js";
import type { CronDescriber } from "../../ports/cron-describer.js";

export interface PreviewCronDeps {
  readonly cron: CronCalculator;
  readonly describer: CronDescriber;
  readonly clock: Clock;
}

export interface PreviewCronOptions {
  /** The same default `SubmitSchedule` applies (`ScheduleDefaults.timezone`). */
  readonly defaultTimezone: string;
}

export interface PreviewCronInput {
  readonly cronExpr: string;
  readonly timezone?: string | undefined;
  readonly count: number;
}

export interface CronPreview {
  readonly cronExpr: string;
  readonly timezone: string;
  readonly description: string;
  readonly occurrences: readonly Date[];
}

/**
 * `GET /api/cron-preview` (005 research R3): the next `count` occurrences of a cron rule and its
 * description. It normalizes the rule with `Timing.cron`, checks it with the same port and calls
 * the same `nextAfter(expr, tz, now)` as `SubmitSchedule`, so its first occurrence is the
 * `nextRunAt` a schedule created at the same instant gets (SC-006). It stores nothing.
 */
export class PreviewCron {
  constructor(
    private readonly deps: PreviewCronDeps,
    private readonly options: PreviewCronOptions,
  ) {}

  execute(input: PreviewCronInput): CronPreview {
    const timezone = input.timezone ?? this.options.defaultTimezone;
    const timing = Timing.cron(input.cronExpr, timezone);
    if (timing.kind !== "cron") throw new Error("unreachable");
    const expr = timing.expr;

    switch (this.deps.cron.check(expr, timezone)) {
      case "syntax":
      case "timezone": // the contracts schema refuses a bad zone first; defensive only
        throw new InvalidCronExpressionError("syntax");
      case "no_future_occurrence":
        throw new InvalidCronExpressionError("no future occurrence");
      case null:
        break;
    }

    const occurrences: Date[] = [];
    let after = this.deps.clock.now();
    while (occurrences.length < input.count) {
      const next = this.deps.cron.nextAfter(expr, timezone, after);
      if (next === null) throw new InvalidCronExpressionError("no future occurrence");
      occurrences.push(next);
      after = next;
    }

    return { cronExpr: expr, timezone, description: this.deps.describer.describe(expr), occurrences };
  }
}
