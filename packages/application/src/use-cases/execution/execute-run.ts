import type {
  AttemptRecord,
  BeginAttemptDecision,
  FinishDecision,
  NextOccurrence,
  Schedule,
  TaskRun,
} from "@sta/domain";
import type { LogFields } from "../../ports/logger.js";
import type { ScheduledDelivery } from "../../ports/scheduler.js";
import { handOff } from "../shared/handoff.js";
import { saveWithRetry, type Decision, type SaveOutcome } from "../shared/save-with-retry.js";
import type { ExecutionDeps, ExecutionOptions } from "./execution-deps.js";
import { runExecutorWithTimeout, type ExecutorOutcome } from "./run-executor-with-timeout.js";

type Stage = "load" | "begin" | "finish";

/** Marks an error already logged as `run.handling_failed`, so it is not logged twice. */
class HandlingFailed extends Error {
  constructor(readonly original: unknown) {
    super("delivery handling failed");
  }
}

/**
 * The delivery handler (research R4). Each delivery runs in its own correlation scope:
 * 1. load the schedule that owns the run (unknown run → skipped, resolves);
 * 2. decide the start on the aggregate and save it (skip, or claim the run and open an attempt);
 * 3. hand off what the decision asks for;
 * 4. run the executor under the schedule's timeout (research R5);
 * 5. reload, decide the finish and save it, then hand off a planned retry.
 * It resolves when the delivery is handled (whatever the task outcome) and rejects only on
 * infrastructure failures, after logging `run.handling_failed`, so the engine redelivers (R2).
 */
export class ExecuteRun {
  constructor(
    private readonly deps: ExecutionDeps,
    private readonly options: ExecutionOptions,
  ) {}

  /** Bound, so it can be passed to an engine as its `DeliveryHandler`. */
  readonly execute = (delivery: ScheduledDelivery): Promise<void> => {
    const attemptCorrelationId = this.deps.ids.next();
    return this.deps.correlation.run(attemptCorrelationId, () =>
      this.#handle(delivery, attemptCorrelationId).catch((error: unknown) => {
        throw error instanceof HandlingFailed ? error.original : error;
      }),
    );
  };

  async #handle(delivery: ScheduledDelivery, correlationId: string): Promise<void> {
    const base: LogFields = {
      runId: delivery.runId,
      attempt: delivery.attempt,
      engine: this.options.engine,
      deliveryCorrelationId: delivery.correlationId,
    };

    const loaded = await this.#stage("load", { ...base, scheduleId: null }, () =>
      this.deps.repository.findByRunId(delivery.runId),
    );
    if (!loaded) {
      this.deps.logger.warn("run.delivery_skipped", { ...base, scheduleId: null, reason: "run_not_found" });
      return;
    }
    const fields: LogFields = {
      ...base,
      scheduleId: loaded.id,
      originCorrelationId: loaded.originCorrelationId,
    };

    const begun = await this.#begin(delivery, loaded, correlationId, fields);
    if (begun?.decision.kind !== "claimed") return;
    const { schedule, decision } = begun;
    const { attempt } = decision;

    const timeoutMs = schedule.settings.timeoutMs;
    this.deps.logger.info("run.attempt_started", {
      ...fields,
      dueAt: attempt.dueAt.toISOString(),
      lagMs: attempt.lagMs,
      timeoutMs,
      type: schedule.type,
    });
    const outcome = await runExecutorWithTimeout({
      executor: this.deps.executors.get(schedule.type),
      payload: schedule.payload,
      runId: attempt.runId,
      attempt: attempt.attemptNo,
      timeoutMs,
      clock: this.deps.clock,
      logger: this.deps.logger.child(fields),
    });

    await this.#finish(attempt, outcome, timeoutMs, correlationId, fields);
  }

  async #begin(
    delivery: ScheduledDelivery,
    loaded: Schedule,
    correlationId: string,
    fields: LogFields,
  ): Promise<SaveOutcome<BeginAttemptDecision> | null> {
    let first: Schedule | null = loaded;
    let decidedAt = this.deps.clock.now();
    const outcome = await this.#stage("begin", fields, () =>
      saveWithRetry({
        repository: this.deps.repository,
        load: () => {
          const schedule = first;
          first = null;
          return schedule ? Promise.resolve(schedule) : this.deps.repository.findByRunId(delivery.runId);
        },
        decide: (schedule) => {
          decidedAt = this.deps.clock.now();
          return schedule.beginAttempt({
            runId: delivery.runId,
            attempt: delivery.attempt,
            deliveryDueAt: delivery.dueAt,
            now: decidedAt,
            policy: this.options.policy,
            next: this.#nextOccurrence(schedule, delivery.runId, decidedAt),
            attemptId: this.deps.ids.next(),
            correlationId,
            random: this.deps.random.next(),
          });
        },
      }),
    );

    if (!outcome) {
      this.deps.logger.warn("run.delivery_skipped", { ...fields, scheduleId: null, reason: "run_not_found" });
      return null;
    }
    const { decision } = outcome;
    if (decision.kind === "skip") {
      this.deps.logger.info("run.delivery_skipped", { ...fields, reason: decision.reason });
      return outcome;
    }
    this.#logBegin(decision, decidedAt, fields);
    await this.#handOff(outcome, correlationId);
    return outcome;
  }

  /**
   * The next occurrence of a recurring schedule, computed before each decision round (research
   * R7): the first cron time strictly after `max(run.scheduledAt, now)`, in the schedule's
   * timezone, with a fresh run id. The domain uses it only where FR-023 allows.
   */
  #nextOccurrence(schedule: Schedule, runId: string, now: Date): NextOccurrence | null {
    const { timing } = schedule;
    if (timing.kind !== "cron") return null;
    const run = schedule.liveRuns.find((live) => live.id === runId);
    const base = run && run.scheduledAt.getTime() > now.getTime() ? run.scheduledAt : now;
    const at = this.deps.cron.nextAfter(timing.expr, timing.timezone, base);
    return at ? { at, runId: this.deps.ids.next() } : null;
  }

  #logBegin(decision: BeginAttemptDecision, now: Date, fields: LogFields): void {
    const { logger } = this.deps;
    const nextFields = (next: TaskRun | null) => ({
      nextRunId: next?.id ?? null,
      nextRunAt: next?.scheduledAt.toISOString() ?? null,
    });
    const materialized = (next: TaskRun | null, trigger: "claim" | "overlap" | "misfire") => {
      if (next) logger.info("run.next_materialized", { ...fields, ...nextFields(next), trigger });
    };
    switch (decision.kind) {
      case "postponed":
        logger.info("run.retry_postponed", {
          ...fields,
          postponedTo: decision.at.toISOString(),
          runningRunId: decision.runningRunId,
        });
        break;
      case "cancelled": {
        const skipped = decision.change.updatedRuns[0];
        if (decision.reason === "OVERLAP_SKIPPED") {
          logger.info("run.overlap_skipped", { ...fields, ...nextFields(decision.next) });
          materialized(decision.next, "overlap");
        } else {
          const lateByMs = now.getTime() - (skipped?.scheduledAt.getTime() ?? now.getTime());
          logger.info("run.misfire_skipped", { ...fields, lateByMs, ...nextFields(decision.next) });
          materialized(decision.next, "misfire");
        }
        break;
      }
      case "claimed":
        materialized(decision.next, "claim");
        break;
      case "skip":
        break;
    }
  }

  async #finish(
    attempt: AttemptRecord,
    outcome: ExecutorOutcome,
    timeoutMs: number,
    correlationId: string,
    fields: LogFields,
  ): Promise<void> {
    const saved = await this.#stage("finish", fields, () =>
      saveWithRetry({
        repository: this.deps.repository,
        load: () => this.deps.repository.findByRunId(attempt.runId),
        decide: (schedule) =>
          schedule.finishAttempt({
            attempt,
            now: this.deps.clock.now(),
            policy: this.options.policy,
            random: this.deps.random.next(),
            outcome,
          }),
      }),
    );

    const decision = saved?.decision;
    if (decision?.kind !== "finished") {
      this.deps.logger.warn("run.late_result_discarded", { ...fields, outcome: outcome.kind });
      return;
    }
    this.#logFinish(decision, outcome, timeoutMs, fields);
    if (saved) await this.#handOff(saved, correlationId);
  }

  #logFinish(
    decision: Extract<FinishDecision, { kind: "finished" }>,
    outcome: ExecutorOutcome,
    timeoutMs: number,
    fields: LogFields,
  ): void {
    const { logger } = this.deps;
    const { attempt, run } = decision;
    const durationMs =
      (attempt.finishedAt?.getTime() ?? attempt.startedAt.getTime()) - attempt.startedAt.getTime();

    if (outcome.kind === "success") {
      logger.info("run.attempt_succeeded", { ...fields, durationMs });
    } else if (outcome.kind === "timeout") {
      logger.warn("run.attempt_timed_out", { ...fields, timeoutMs });
    } else {
      const unclassified = outcome.error.code === "EXECUTOR_ERROR" && outcome.cause !== undefined;
      logger.warn("run.attempt_failed", {
        ...fields,
        durationMs,
        errorCode: outcome.error.code,
        retryable: outcome.error.retryable,
        ...(unclassified ? { err: outcome.cause } : {}),
      });
    }

    const errorCode = run.lastError?.code;
    switch (decision.runStatus) {
      case "retrying":
        if (decision.held) {
          logger.info("run.retry_held", { ...fields, scheduleStatus: "paused" });
        } else {
          logger.info("run.retry_scheduled", {
            ...fields,
            nextAttempt: run.nextAttemptNo,
            nextAttemptAt: decision.retryAt?.toISOString(),
            delayMs: (decision.retryAt?.getTime() ?? 0) - (attempt.finishedAt?.getTime() ?? 0),
          });
        }
        break;
      case "failed":
        logger.warn("run.failed", { ...fields, errorCode, attempts: run.attemptCount });
        break;
      case "cancelled":
        logger.info("run.cancelled_after_failure", { ...fields, errorCode });
        break;
      case "success":
        break;
    }
    if (decision.scheduleCompleted) {
      logger.info("schedule.completed", { ...fields, finalRunStatus: decision.runStatus });
    }
  }

  /** Hands off what a saved decision asks for, skipping runs the save left alone. */
  async #handOff(saved: SaveOutcome<Decision>, correlationId: string): Promise<void> {
    const skipped = new Set(saved.skippedRunIds);
    const runs = saved.decision.change.toHandOff.filter((run) => !skipped.has(run.id));
    if (runs.length === 0) return;
    await handOff(runs, {
      deps: this.deps,
      options: this.options,
      scheduleId: saved.schedule.id,
      correlationId,
    });
  }

  /** Runs one stage; on failure logs `run.handling_failed` once and rethrows (R2). */
  async #stage<T>(stage: Stage, fields: LogFields, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof HandlingFailed) throw error;
      this.deps.logger.warn("run.handling_failed", { ...fields, stage, err: error });
      throw new HandlingFailed(error);
    }
  }
}
