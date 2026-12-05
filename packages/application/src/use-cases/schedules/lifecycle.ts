import {
  InvalidStateTransitionError,
  ScheduleNotFoundError,
  type LifecycleAction,
  type Schedule,
  type ScheduleChange,
  type TaskRun,
} from "@sta/domain";
import { ConcurrentModificationError } from "../../ports/schedule-repository.js";
import { toSummary, type ScheduleSummary } from "../../read-models/schedule-views.js";
import { currentCorrelationId, handOff, withdraw } from "../shared/handoff.js";
import type { ScheduleDeps, ScheduleUseCaseOptions } from "./schedule-deps.js";

type Decide = (schedule: Schedule, now: Date) => ScheduleChange;

/** What the command did, for its own log record. */
export interface LifecycleOutcome {
  readonly change: ScheduleChange;
  /** Changed runs that were no longer open when saved (left alone, e.g. executing). */
  readonly skipped: ReadonlySet<string>;
}

/** 3 rounds: execution writes bump the version too (003 research R3). */
const ROUNDS = 3;

/**
 * The shared flow of pause, resume and cancel (research R6, FR-036):
 * 1. load the schedule and its open runs (unknown id → `ScheduleNotFoundError`);
 * 2. decide the change on the domain aggregate (refused → `InvalidStateTransitionError`, nothing written);
 * 3. save it conditionally on the version it was decided from; if another change won the race,
 *    reload and decide again, up to `ROUNDS` times; then it is refused, never applied blindly;
 * 4. after commit, hand off and withdraw the affected runs, best effort, skipping runs the save
 *    left alone;
 * 5. answer with the updated summary.
 */
export async function runLifecycle(
  deps: ScheduleDeps,
  options: ScheduleUseCaseOptions,
  input: { readonly id: string; readonly action: LifecycleAction; readonly decide: Decide },
  report: (outcome: LifecycleOutcome) => void,
): Promise<ScheduleSummary> {
  const { id, action, decide } = input;
  for (let round = 1; ; round += 1) {
    const schedule = await deps.repository.findById(id);
    if (!schedule) throw new ScheduleNotFoundError(id);
    const expectedVersion = schedule.version;

    let change: ScheduleChange;
    try {
      change = decide(schedule, deps.clock.now());
    } catch (error) {
      if (error instanceof InvalidStateTransitionError) {
        deps.logger.info("schedule.state_transition_refused", {
          scheduleId: id,
          engine: options.engine,
          from: error.from,
          action,
        });
      }
      throw error;
    }

    let skippedRunIds: readonly string[];
    try {
      ({ skippedRunIds } = await deps.repository.save(schedule, change, expectedVersion));
    } catch (error) {
      if (!(error instanceof ConcurrentModificationError)) throw error;
      if (round < ROUNDS) {
        deps.logger.debug("schedule.concurrent_modification_retried", {
          scheduleId: id,
          engine: options.engine,
          action,
        });
        continue;
      }
      const current = await deps.repository.findById(id);
      const refused = new InvalidStateTransitionError(current?.status ?? schedule.status, action);
      deps.logger.info("schedule.state_transition_refused", {
        scheduleId: id,
        engine: options.engine,
        from: refused.from,
        action,
      });
      throw refused;
    }

    const skipped = new Set(skippedRunIds);
    const keep = (runs: readonly TaskRun[]) => runs.filter((run) => !skipped.has(run.id));
    const context = { deps, options, scheduleId: id, correlationId: currentCorrelationId(deps) };
    await withdraw(keep(change.toWithdraw), context);
    await handOff(keep(change.toHandOff), context);
    report({ change, skipped });

    const detail = await deps.queries.detail(id);
    if (!detail) throw new ScheduleNotFoundError(id);
    return toSummary(detail);
  }
}
