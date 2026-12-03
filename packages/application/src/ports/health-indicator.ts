/**
 * Checks one external dependency. `check` resolves when the dependency is reachable and rejects
 * otherwise; it must settle promptly once `signal` aborts.
 */
export interface HealthIndicator {
  readonly name: string;
  check(signal: AbortSignal): Promise<void>;
}

export const HEALTH_INDICATORS = Symbol("HEALTH_INDICATORS");
