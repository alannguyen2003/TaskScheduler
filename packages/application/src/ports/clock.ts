/**
 * Source of time. Inner layers never read the system clock directly (Constitution I/II);
 * tests use `FakeClock` from `@sta/application/testing`.
 */
export interface Clock {
  now(): Date;
  /**
   * Resolves after `ms` milliseconds of this clock's time. Rejects with `signal.reason` as soon
   * as `signal` aborts (or immediately if it is already aborted).
   */
  delay(ms: number, signal?: AbortSignal): Promise<void>;
}

export const CLOCK = Symbol("CLOCK");
