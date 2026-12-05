import type { Schedule, ScheduleChange, TaskRun } from "@sta/domain";

export interface SaveResult {
  /** Changed runs whose stored row no longer had their loaded version; they were not written. */
  readonly skippedRunIds: readonly string[];
}

/**
 * Write side of schedules: one aggregate (a schedule and its live runs: `pending`, `retrying`,
 * `running`) per call, each call one transaction (002 research R6, 003 research R3). Every
 * guarding write is conditional (Constitution III).
 */
export interface ScheduleRepository {
  /** Inserts a new schedule with its first run. Throws `IdempotencyKeyTakenError` on a key clash. */
  insert(schedule: Schedule, firstRun: TaskRun): Promise<void>;
  findById(id: string): Promise<Schedule | null>;
  findByIdempotencyKey(key: string): Promise<Schedule | null>;
  /** The schedule that owns `runId`, with its live runs; null if the run does not exist. */
  findByRunId(runId: string): Promise<Schedule | null>;
  /**
   * Persists `schedule`'s new state and everything in `change`, in this order (003 data-model
   * §3.3): the schedule, the updated runs, the new runs, the new attempts, the finished attempts.
   * The schedule row is updated only if its version is still `expectedVersion` (else
   * `ConcurrentModificationError`, nothing written). Each updated run is written only while its
   * stored version is still `run.loadedVersion`; others are skipped and reported.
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
