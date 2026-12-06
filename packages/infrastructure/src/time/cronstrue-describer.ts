import type { CronDescriber } from "@sta/application";
import cronstrue from "cronstrue";

const OPTIONS = { use24HourTimeFormat: true, verbose: false, throwExceptionOnParseError: true } as const;

/**
 * `CronDescriber` on cronstrue 3, in English (005 research R2). The calculator decides validity;
 * this adapter only words a rule, and falls back to the rule itself rather than throw.
 */
export class CronstrueDescriber implements CronDescriber {
  describe(expr: string): string {
    const trimmed = expr.trim();
    try {
      return cronstrue.toString(trimmed, OPTIONS);
    } catch {
      return trimmed;
    }
  }
}
