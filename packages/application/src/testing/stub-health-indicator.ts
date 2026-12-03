import type { HealthIndicator } from "../ports/health-indicator.js";

export type StubMode = "up" | "down" | "hang";

/**
 * Scripted `HealthIndicator`: "up" resolves, "down" rejects, "hang" stays pending until its
 * signal aborts. Records how often it was called and the last signal it received.
 */
export class StubHealthIndicator implements HealthIndicator {
  calls = 0;
  lastSignal: AbortSignal | undefined;

  constructor(
    readonly name: string,
    public mode: StubMode = "up",
  ) {}

  check(signal: AbortSignal): Promise<void> {
    this.calls += 1;
    this.lastSignal = signal;
    switch (this.mode) {
      case "up":
        return Promise.resolve();
      case "down":
        return Promise.reject(new Error(`${this.name} is down`));
      case "hang":
        return new Promise<void>((_resolve, reject) => {
          if (signal.aborted) reject(signal.reason as Error);
          signal.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
        });
    }
  }
}
