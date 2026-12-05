/** The notice that a run attempt is due (specs/002-schedule-api/contracts/scheduler-port.md). */
export interface ScheduledDelivery {
  readonly runId: string;
  /** The attempt number this delivery is for (1 for the first attempt). */
  readonly attempt: number;
  /** UTC. */
  readonly dueAt: Date;
  /** The correlation id of the request that caused the hand-off. */
  readonly correlationId: string;
}

/**
 * The scheduling engine, producer half (feature 002). Obligations P1–P6 of the contract apply to
 * every implementation:
 * - `scheduleRun` is an upsert per `(runId, attempt)`: a new `dueAt` replaces the old one (P1);
 * - `unscheduleRun` withdraws every attempt of the run, and is a no-op for unknown runs (P2);
 * - a rejected promise means "not handed off"; callers log it and never retry inline (P6).
 */
export interface SchedulerPort {
  scheduleRun(delivery: ScheduledDelivery): Promise<void>;
  unscheduleRun(runId: string): Promise<void>;
}

export const SCHEDULER = Symbol("SCHEDULER");

/** The engines `SCHEDULER_ENGINE` selects between (003). */
export type EngineName = "bullmq" | "db";

/**
 * Handles one due delivery. Resolving means "handled" (never delivered again); rejecting means
 * "redeliver the same delivery after about 5 s" (003 research R2).
 */
export type DeliveryHandler = (delivery: ScheduledDelivery) => Promise<void>;

/**
 * A full engine: the producer half plus the consumer half (specs/003-scheduler-engine/contracts/
 * scheduler-engine.md, obligations E1–E13).
 */
export interface SchedulerEngine extends SchedulerPort {
  readonly name: EngineName;
  /** Begin intake. At most `concurrency` handler calls are in flight per engine instance. */
  start(handler: DeliveryHandler): Promise<void>;
  /** Stop intake at once; await in-flight handlers for up to `drainMs`, then return anyway. */
  stop(options: { readonly drainMs: number }): Promise<void>;
  /** Resolves when the backing store is reachable; rejects otherwise. Settles promptly on abort. */
  check(signal: AbortSignal): Promise<void>;
}

export const SCHEDULER_ENGINE = Symbol("SCHEDULER_ENGINE");
