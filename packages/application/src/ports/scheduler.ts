/** The notice that a run attempt is due (specs/002-schedule-api/contracts/scheduler-port.md). */
export interface ScheduledDelivery {
  readonly runId: string;
  /** 1 in feature 002. */
  readonly attempt: number;
  /** UTC. */
  readonly dueAt: Date;
  /** The correlation id of the request that caused the hand-off. */
  readonly correlationId: string;
}

/**
 * The scheduling engine, producer half (feature 002). Feature 003 adds `start`, `stop` and
 * `health`. Obligations P1–P6 of the contract apply to every implementation:
 * - `scheduleRun` is an upsert per `(runId, attempt)`: a new `dueAt` replaces the old one (P1);
 * - `unscheduleRun` withdraws every attempt of the run, and is a no-op for unknown runs (P2);
 * - a rejected promise means "not handed off"; callers log it and never retry inline (P6).
 */
export interface SchedulerPort {
  scheduleRun(delivery: ScheduledDelivery): Promise<void>;
  unscheduleRun(runId: string): Promise<void>;
}

export const SCHEDULER = Symbol("SCHEDULER");
