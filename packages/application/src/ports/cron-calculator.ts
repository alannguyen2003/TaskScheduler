export type CronProblem = "syntax" | "timezone" | "no_future_occurrence";

/** Evaluates standard 5-field cron expressions in IANA timezones (research R4). */
export interface CronCalculator {
  /** `null` when the expression is valid and fires in the future; otherwise why not. Never throws. */
  check(expr: string, timezone: string): CronProblem | null;
  /** The first occurrence strictly after `after`, or `null` if there is none (or the input is invalid). */
  nextAfter(expr: string, timezone: string, after: Date): Date | null;
}

export const CRON_CALCULATOR = Symbol("CRON_CALCULATOR");
