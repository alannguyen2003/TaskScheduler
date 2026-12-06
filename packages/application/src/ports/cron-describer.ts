/** Plain-words English description of a valid 5-field cron expression (005 research R2). */
export interface CronDescriber {
  /** Never throws. For input it cannot describe, returns the trimmed expression itself. */
  describe(expr: string): string;
}

export const CRON_DESCRIBER = Symbol("CRON_DESCRIBER");
