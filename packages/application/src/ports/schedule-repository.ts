import type { Schedule, ScheduleChange, TaskRun } from "@sta/domain";

export interface SaveResult {
  /** Changed runs that were no longer open when saved (e.g. a worker started them, feature 003). */
  readonly skippedRunIds: readonly string[];
}

/**
 * Write side of schedules: one aggregate (a schedule and its open runs) per call, each call one
 * transaction (research R6). Every guarding write is conditional (Constitution III).
 */
export interface ScheduleRepository {
  /** Inserts a new schedule with its first run. Throws `IdempotencyKeyTakenError` on a key clash. */
  insert(schedule: Schedule, firstRun: TaskRun): Promise<void>;
  findById(id: string): Promise<Schedule | null>;
  findByIdempotencyKey(key: string): Promise<Schedule | null>;
  /**
   * Persists `schedule`'s new state and `change`'s runs. The schedule row is updated only if its
   * version is still `expectedVersion` (else `ConcurrentModificationError`, nothing written). Each
   * updated run is written only while it is still `pending` or `retrying`; others are skipped.
   */
  save(schedule: Schedule, change: ScheduleChange, expectedVersion: number): Promise<SaveResult>;
}

export const SCHEDULE_REPOSITORY = Symbol("SCHEDULE_REPOSITORY");

/** Application-level signal: the idempotency key is already bound. Never sent over HTTP. */
export class IdempotencyKeyTakenError extends Error {
  constructor(readonly key: string) {
    super("Idempotency key is already bound to a schedule");
    this.name = "IdempotencyKeyTakenError";
  }
}

/** Application-level signal: the schedule changed since it was loaded. Never sent over HTTP. */
export class ConcurrentModificationError extends Error {
  constructor(readonly scheduleId: string) {
    super("Schedule was modified concurrently");
    this.name = "ConcurrentModificationError";
  }
}
