import type { ErrorDetail } from "../errors/domain-error.js";
import { InvalidPayloadError } from "./errors.js";

export const MAX_ATTEMPTS_RANGE = { min: 1, max: 10 } as const;
export const TIMEOUT_MS_RANGE = { min: 1000, max: 300_000 } as const;

/** Resolved at creation (override or default) and stored on the schedule (FR-004). */
export interface ExecutionSettings {
  readonly maxAttempts: number;
  readonly timeoutMs: number;
}

const inRange = (value: number, range: { min: number; max: number }) =>
  Number.isInteger(value) && value >= range.min && value <= range.max;

export const ExecutionSettings = {
  of(maxAttempts: number, timeoutMs: number): ExecutionSettings {
    const details: ErrorDetail[] = [];
    if (!inRange(maxAttempts, MAX_ATTEMPTS_RANGE)) {
      details.push({ path: "maxAttempts", message: "must be an integer between 1 and 10" });
    }
    if (!inRange(timeoutMs, TIMEOUT_MS_RANGE)) {
      details.push({ path: "timeoutMs", message: "must be an integer between 1000 and 300000" });
    }
    if (details.length > 0) throw new InvalidPayloadError(details);
    return Object.freeze({ maxAttempts, timeoutMs });
  },
};
