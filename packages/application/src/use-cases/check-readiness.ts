import type { Clock } from "../ports/clock.js";
import type { HealthIndicator } from "../ports/health-indicator.js";
import type { Logger } from "../ports/logger.js";
import type { EngineName } from "../ports/scheduler.js";

export type CheckStatus = "ok" | "down";

export interface ReadinessResult {
  readonly ready: boolean;
  readonly checks: Readonly<Record<string, CheckStatus>>;
  readonly engine: EngineName;
}

export interface CheckReadinessOptions {
  /** Per-check bound; a check still pending after this is "down" (FR-018). */
  readonly timeoutMs: number;
  readonly engine: EngineName;
}

class CheckTimeout extends Error {
  constructor(name: string, timeoutMs: number) {
    super(`${name} check timed out after ${timeoutMs} ms`);
    this.name = "CheckTimeout";
  }
}

/**
 * Is the service ready to serve? Runs every dependency check in parallel, each bounded by
 * `timeoutMs` on the injected clock; a timed-out check has its signal aborted (data-model §4).
 */
export class CheckReadiness {
  constructor(
    private readonly indicators: readonly HealthIndicator[],
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly options: CheckReadinessOptions,
  ) {}

  async execute(): Promise<ReadinessResult> {
    const results = await Promise.all(
      this.indicators.map(async (indicator) => [indicator.name, await this.check(indicator)] as const),
    );
    const checks = Object.fromEntries(results);
    return {
      ready: results.every(([, status]) => status === "ok"),
      checks,
      engine: this.options.engine,
    };
  }

  private async check(indicator: HealthIndicator): Promise<CheckStatus> {
    const checkControl = new AbortController();
    const timerControl = new AbortController();
    const timeout = this.clock.delay(this.options.timeoutMs, timerControl.signal).then(
      () => {
        throw new CheckTimeout(indicator.name, this.options.timeoutMs);
      },
      () => undefined, // timer cancelled because the check settled first
    );

    try {
      await Promise.race([indicator.check(checkControl.signal), timeout]);
      return "ok";
    } catch (err) {
      const reason = err instanceof CheckTimeout ? "timeout" : "error";
      if (reason === "timeout") checkControl.abort(err);
      this.logger.warn("readiness.check_failed", { check: indicator.name, reason, err });
      return "down";
    } finally {
      timerControl.abort();
    }
  }
}
