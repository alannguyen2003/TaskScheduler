export interface BackoffSettings {
  readonly baseMs: number;
  readonly maxMs: number;
}

/**
 * The wait before the attempt after failed attempt `failedAttemptNo` (n), with equal jitter
 * (research R6, FR-019): `d = min(maxMs, baseMs · 2^(n−1))`, result in `[d/2, d]`.
 * `r` is a value in `[0, 1)` from the `Random` port; the domain never draws randomness itself.
 */
export function backoffDelayMs(failedAttemptNo: number, settings: BackoffSettings, r: number): number {
  const exponent = Math.max(0, failedAttemptNo - 1);
  const d = Math.min(settings.maxMs, settings.baseMs * 2 ** exponent);
  return Math.round(d / 2 + (r * d) / 2);
}
