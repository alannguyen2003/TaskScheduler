import type { ExecutionQueries, StalledCandidate } from "../../ports/execution-queries.js";
import type { LogFields } from "../../ports/logger.js";
import { currentCorrelationId, handOff } from "../shared/handoff.js";
import { saveWithRetry } from "../shared/save-with-retry.js";
import type { ExecutionDeps, ExecutionOptions } from "./execution-deps.js";

export type RecoveryDeps = Pick<
  ExecutionDeps,
  "repository" | "scheduler" | "clock" | "ids" | "random" | "logger" | "correlation"
> & { readonly queries: ExecutionQueries };

export interface StallRecoveryOptions extends ExecutionOptions {
  /** `STALL_GRACE_MS`: how long past its timeout an attempt may run before it counts as lost. */
  readonly stallGraceMs: number;
}

/** Stalled runs examined per pass (research R9); the rest wait for the next pass. */
export const STALL_BATCH_SIZE = 100;

/**
 * Stalled-run recovery (research R9, FR-025), one pass. Each `running` attempt that outlived its
 * schedule's timeout plus the grace is ended as `stalled` (`RUN_STALLED`, retryable) through the
 * aggregate and the version guard, then its retry is handed off under the pass's correlation id.
 * A lost race means someone else ended the attempt; the re-decision is then a no-op (FR-026).
 * A pass never rejects: failures are logged as `stall_recovery.failed`.
 */
export class RecoverStalledRuns {
  constructor(
    private readonly deps: RecoveryDeps,
    private readonly options: StallRecoveryOptions,
  ) {}

  async execute(): Promise<{ recovered: number }> {
    const { clock, logger, queries } = this.deps;
    const startedAt = clock.now();
    let candidates: StalledCandidate[];
    try {
      candidates = await queries.findStalled(startedAt, this.options.stallGraceMs, STALL_BATCH_SIZE);
    } catch (err) {
      logger.error("stall_recovery.failed", { engine: this.options.engine, err });
      return { recovered: 0 };
    }

    let recovered = 0;
    for (const candidate of candidates) {
      if (await this.#recover(candidate)) recovered += 1;
    }

    const durationMs = clock.now().getTime() - startedAt.getTime();
    const level = recovered > 0 ? "info" : "debug";
    logger[level]("stall_recovery.completed", { engine: this.options.engine, recovered, durationMs });
    return { recovered };
  }

  /** Recovers one candidate; true if this pass ended its attempt. */
  async #recover({ scheduleId, attempt }: StalledCandidate): Promise<boolean> {
    const { repository, clock, random, logger } = this.deps;
    const fields: LogFields = {
      scheduleId,
      runId: attempt.runId,
      attempt: attempt.attemptNo,
      engine: this.options.engine,
    };
    try {
      const saved = await saveWithRetry({
        repository,
        load: () => repository.findByRunId(attempt.runId),
        decide: (schedule) =>
          schedule.recoverStalled({
            attempt,
            now: clock.now(),
            policy: this.options.policy,
            random: random.next(),
          }),
      });
      const decision = saved?.decision;
      if (!saved || decision?.kind !== "finished") return false;

      const finishedAt = decision.attempt.finishedAt ?? clock.now();
      logger.warn("run.stalled_recovered", {
        ...fields,
        originCorrelationId: saved.schedule.originCorrelationId,
        startedAt: attempt.startedAt.toISOString(),
        stalledForMs: finishedAt.getTime() - attempt.startedAt.getTime(),
        runStatus: decision.runStatus,
      });
      const skipped = new Set(saved.skippedRunIds);
      const runs = decision.change.toHandOff.filter((run) => !skipped.has(run.id));
      if (runs.length > 0) {
        await handOff(runs, {
          deps: this.deps,
          options: this.options,
          scheduleId: saved.schedule.id,
          correlationId: currentCorrelationId(this.deps),
        });
      }
      return true;
    } catch (err) {
      logger.warn("stall_recovery.failed", { ...fields, err });
      return false;
    }
  }
}
