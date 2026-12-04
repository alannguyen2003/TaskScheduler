import { InvalidCronExpressionError, InvalidPayloadError } from "./errors.js";

/**
 * When a schedule fires: once at an absolute UTC instant, or on a 5-field cron expression in an
 * IANA timezone. Whether a cron expression parses and still has a future occurrence is decided by
 * the `CronCalculator` port; whether a one-off time is in the future is decided by the use case,
 * which knows `now` (data-model §1.1).
 */
export type Timing =
  | { readonly kind: "once"; readonly at: Date }
  | { readonly kind: "cron"; readonly expr: string; readonly timezone: string };

export const Timing = {
  once(at: Date): Timing {
    if (Number.isNaN(at.getTime())) {
      throw new InvalidPayloadError([{ path: "scheduleAt", message: "must be a valid date-time" }]);
    }
    return Object.freeze({ kind: "once", at: new Date(at.getTime()) });
  },

  cron(expr: string, timezone: string): Timing {
    const trimmed = expr.trim();
    if (trimmed === "" || trimmed.split(/\s+/).length !== 5) throw new InvalidCronExpressionError("syntax");
    if (timezone.trim() === "") {
      throw new InvalidPayloadError([{ path: "timezone", message: "must be an IANA timezone name" }]);
    }
    return Object.freeze({ kind: "cron", expr: trimmed, timezone });
  },
};
