import type { CronCalculator, CronProblem } from "../ports/cron-calculator.js";

export interface StubCronEntry {
  readonly expr: string;
  readonly timezone: string;
  readonly problem?: CronProblem | null;
  /**
   * The answer of `nextAfter`. Either one date for any `after`, or a function of `after`
   * (e.g. "the next whole hour"), so tests can move a `FakeClock` freely.
   */
  readonly next?: Date | null | ((after: Date) => Date | null);
  /** When set, the entry answers only this exact `after`. */
  readonly after?: Date;
}

/**
 * `CronCalculator` for use-case tests (research R4): answers from a programmed table and throws
 * for anything unprogrammed, so a test can never silently depend on real cron evaluation.
 */
export class StubCronCalculator implements CronCalculator {
  readonly #entries: StubCronEntry[] = [];

  constructor(entries: readonly StubCronEntry[] = []) {
    entries.forEach((entry) => this.define(entry));
  }

  define(entry: StubCronEntry): this {
    this.#entries.unshift(entry);
    return this;
  }

  check(expr: string, timezone: string): CronProblem | null {
    return this.#find(expr, timezone).problem ?? null;
  }

  nextAfter(expr: string, timezone: string, after: Date): Date | null {
    const entry = this.#find(expr, timezone, after);
    if (entry.problem) return null;
    const next = entry.next ?? null;
    return typeof next === "function" ? next(after) : next;
  }

  #find(expr: string, timezone: string, after?: Date): StubCronEntry {
    const entry = this.#entries.find(
      (candidate) =>
        candidate.expr === expr &&
        candidate.timezone === timezone &&
        (after === undefined ||
          candidate.after === undefined ||
          candidate.after.getTime() === after.getTime()),
    );
    if (!entry) {
      throw new Error(`StubCronCalculator: nothing programmed for "${expr}" in ${timezone}`);
    }
    return entry;
  }
}
