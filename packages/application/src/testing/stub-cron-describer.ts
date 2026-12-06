import type { CronDescriber } from "../ports/cron-describer.js";

/** `CronDescriber` for use-case tests: `"described: <expr>"`, or a scripted text per expression. */
export class StubCronDescriber implements CronDescriber {
  constructor(private readonly scripted: Readonly<Record<string, string>> = {}) {}

  describe(expr: string): string {
    const trimmed = expr.trim();
    return this.scripted[trimmed] ?? `described: ${trimmed}`;
  }
}
