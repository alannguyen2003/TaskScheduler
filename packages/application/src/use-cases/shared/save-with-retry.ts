import { ScheduleChange, type Schedule } from "@sta/domain";
import { ConcurrentModificationError, type ScheduleRepository } from "../../ports/schedule-repository.js";

/** Any domain decision: it carries the change to save. */
export interface Decision {
  readonly change: ScheduleChange;
}

export interface SaveWithRetryInput<D extends Decision> {
  readonly repository: Pick<ScheduleRepository, "save">;
  /** Loads the aggregate afresh; null when it no longer exists. */
  readonly load: () => Promise<Schedule | null>;
  /** Decides on the loaded aggregate (mutating it). May throw a domain error, which is let through. */
  readonly decide: (schedule: Schedule) => D;
  /** How many load–decide–save rounds before a lost race is thrown. */
  readonly rounds?: number;
  /** Called after round `round` lost the race, before the next round. */
  readonly onRetry?: (round: number) => void;
}

export interface SaveOutcome<D extends Decision> {
  /** The aggregate as decided (its new state when saved). */
  readonly schedule: Schedule;
  readonly decision: D;
  /** False when the change was empty and nothing was written. */
  readonly saved: boolean;
  /** Changed runs the save skipped because their stored version had moved on. */
  readonly skippedRunIds: readonly string[];
}

export const SAVE_ROUNDS = 3;

/**
 * The re-decision loop of 003 research R3: load → decide → save conditionally on the version the
 * decision was made from. On `ConcurrentModificationError` it reloads and decides again, up to
 * `rounds` times, then throws the last error (the delivery handler rejects and the engine
 * redelivers). A decision that changed nothing (empty lists, version unchanged) is never saved;
 * a status-only change (empty lists, version bumped) is. Returns null if the aggregate is gone.
 */
export async function saveWithRetry<D extends Decision>(
  input: SaveWithRetryInput<D>,
): Promise<SaveOutcome<D> | null> {
  const rounds = input.rounds ?? SAVE_ROUNDS;
  for (let round = 1; ; round += 1) {
    const schedule = await input.load();
    if (!schedule) return null;
    const expectedVersion = schedule.version;
    const decision = input.decide(schedule);
    if (ScheduleChange.isEmpty(decision.change) && schedule.version === expectedVersion) {
      return { schedule, decision, saved: false, skippedRunIds: [] };
    }
    try {
      const { skippedRunIds } = await input.repository.save(schedule, decision.change, expectedVersion);
      return { schedule, decision, saved: true, skippedRunIds };
    } catch (error) {
      if (!(error instanceof ConcurrentModificationError) || round >= rounds) throw error;
      input.onRetry?.(round);
    }
  }
}
