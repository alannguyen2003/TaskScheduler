import type { HealthIndicator, SchedulerEngine } from "@sta/application";

/**
 * The readiness check named `engine`: the active engine's own `check` (003 FR-035, research
 * R17), so readiness follows `SCHEDULER_ENGINE` without a separate client to its backing store.
 */
export function engineHealthIndicator(engine: SchedulerEngine): HealthIndicator {
  return { name: "engine", check: (signal) => engine.check(signal) };
}
