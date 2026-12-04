import type { CronCalculator, CronProblem } from "@sta/application";
import { CronExpressionParser, type CronExpression } from "cron-parser";

/**
 * One field: a list of `*`, values or ranges, each with an optional step. Values are numbers or
 * three-letter names (MON, JAN). Anything else (`?`, `L`, `W`, `#`, macros) is refused before the
 * library sees it; the library checks the ranges and where names are allowed.
 */
const FIELD =
  /^(\*|[0-9]+|[A-Za-z]{3})(-([0-9]+|[A-Za-z]{3}))?(\/[0-9]+)?(,(\*|[0-9]+|[A-Za-z]{3})(-([0-9]+|[A-Za-z]{3}))?(\/[0-9]+)?)*$/;

/** The library reports an impossible date (30 February, 31 April) with this message. */
const IMPOSSIBLE_DATE = "Invalid explicit day of month definition";

/** Fixed reference for `check`: an expression without a year field that fires once fires forever. */
const REFERENCE = new Date("2000-01-01T00:00:00.000Z");

/** Bounds the search past DST gaps and the library's own iteration. */
const MAX_SKIPPED = 16;

function isIanaTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function shapeIsValid(expr: string): boolean {
  const fields = expr.trim().split(/\s+/);
  return fields.length === 5 && fields.every((field) => FIELD.test(field));
}

/** The local hour and minute of `instant` in `timezone`. */
function wallClock(instant: Date, timezone: string): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(instant);
  const value = (type: "hour" | "minute") => Number(parts.find((part) => part.type === type)?.value);
  return { hour: value("hour"), minute: value("minute") };
}

type Parsed = { ok: true; expression: CronExpression } | { ok: false; problem: CronProblem };

function parse(expr: string, timezone: string, after: Date): Parsed {
  if (!shapeIsValid(expr)) return { ok: false, problem: "syntax" };
  if (!isIanaTimezone(timezone)) return { ok: false, problem: "timezone" };
  try {
    return {
      ok: true,
      expression: CronExpressionParser.parse(expr.trim(), { currentDate: after, tz: timezone }),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return { ok: false, problem: message.includes(IMPOSSIBLE_DATE) ? "no_future_occurrence" : "syntax" };
  }
}

/**
 * The first occurrence strictly after the parse's `currentDate` whose local wall-clock time is
 * one the expression names. The library moves a local time skipped by a DST jump forward (02:30
 * → 03:30); the spec says such a time does not fire that day, so those occurrences are dropped.
 */
function firstOccurrence(expression: CronExpression, timezone: string): Date | null {
  const minutes = new Set<number>(expression.fields.minute.values);
  const hours = new Set<number>(expression.fields.hour.values);
  try {
    for (let i = 0; i <= MAX_SKIPPED; i += 1) {
      const candidate = expression.next().toDate();
      const local = wallClock(candidate, timezone);
      if (minutes.has(local.minute) && hours.has(local.hour)) return candidate;
    }
  } catch {
    // The library gives up when no date matches within its iteration limit.
  }
  return null;
}

/** `CronCalculator` on `cron-parser`: 5-field cron in IANA timezones (research R4). */
export class CronParserCalculator implements CronCalculator {
  check(expr: string, timezone: string): CronProblem | null {
    const parsed = parse(expr, timezone, REFERENCE);
    if (!parsed.ok) return parsed.problem;
    return firstOccurrence(parsed.expression, timezone) === null ? "no_future_occurrence" : null;
  }

  nextAfter(expr: string, timezone: string, after: Date): Date | null {
    const parsed = parse(expr, timezone, after);
    return parsed.ok ? firstOccurrence(parsed.expression, timezone) : null;
  }
}
