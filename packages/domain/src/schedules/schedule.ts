import {
  InvalidCronExpressionError,
  InvalidStateTransitionError,
  ScheduleInPastError,
  type LifecycleAction,
} from "./errors.js";
import type {
  BeginAttemptDecision,
  BeginAttemptInput,
  FinishAttemptInput,
  FinishDecision,
  NextOccurrence,
  RecoverStalledInput,
  SkipReason,
} from "../execution/execution-policy.js";
import { backoffDelayMs } from "../execution/retry-policy.js";
import { RUN_ERROR_CODES } from "../execution/task-error.js";
import type { ExecutionSettings } from "./execution-settings.js";
import type { IdempotencyKey, RequestFingerprint, SourceName } from "./idempotency.js";
import type { TaskPayload } from "./payloads/task-payload.js";
import { AttemptRecord } from "./run-attempt.js";
import { ScheduleChange } from "./schedule-change.js";
import { TaskRun, type RunError } from "./task-run.js";
import type { ScheduleStatus, TaskType } from "./task-type.js";

export { ScheduleChange } from "./schedule-change.js";
import type { Timing } from "./timing.js";

export interface ScheduleIdempotency {
  readonly key: IdempotencyKey;
  readonly fingerprint: RequestFingerprint;
}

export interface ScheduleProps {
  readonly id: string;
  readonly payload: TaskPayload;
  readonly timing: Timing;
  readonly status: ScheduleStatus;
  readonly settings: ExecutionSettings;
  readonly idempotency: ScheduleIdempotency | null;
  readonly source: SourceName | null;
  readonly originCorrelationId: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly version: number;
}

/** How a finished attempt left its run (part of a `FinishDecision`). */
interface RunEnding {
  readonly runStatus: "success" | "retrying" | "failed" | "cancelled";
  readonly retryAt: Date | null;
  readonly held: boolean;
}

export interface CreateScheduleInput {
  readonly id: string;
  readonly runId: string;
  readonly payload: TaskPayload;
  readonly timing: Timing;
  readonly settings: ExecutionSettings;
  readonly idempotency: ScheduleIdempotency | null;
  readonly source: SourceName | null;
  readonly originCorrelationId: string;
  /** The one-off time, or the first cron occurrence strictly after `now`. */
  readonly firstDueAt: Date;
  readonly now: Date;
}

/**
 * The definition of a task and when it happens; the aggregate root of its live runs: open ones
 * (`pending`/`retrying`) and the one executing (`running`). Lifecycle commands act only on open
 * runs; execution decisions (003) see all of them. Every method takes `now`; the domain never
 * reads the clock. Every decision that changes something bumps `version` (003 research R3).
 */
export class Schedule {
  protected constructor(
    protected state: ScheduleProps,
    /** Live runs: `pending`, `retrying` and `running`. */
    protected runs: TaskRun[],
  ) {}

  static create(input: CreateScheduleInput): { schedule: Schedule; change: ScheduleChange } {
    if (input.firstDueAt.getTime() <= input.now.getTime()) throw new ScheduleInPastError(input.now);
    const run = TaskRun.plan({
      id: input.runId,
      scheduleId: input.id,
      scheduledAt: input.firstDueAt,
      now: input.now,
    });
    const schedule = new Schedule(
      {
        id: input.id,
        payload: input.payload,
        timing: input.timing,
        status: "active",
        settings: input.settings,
        idempotency: input.idempotency,
        source: input.source,
        originCorrelationId: input.originCorrelationId,
        createdAt: input.now,
        updatedAt: input.now,
        version: 0,
      },
      [run],
    );
    return { schedule, change: { updatedRuns: [], newRuns: [run], toHandOff: [run], toWithdraw: [] } };
  }

  /**
   * Rebuilds a stored schedule with its live runs (finished runs are dropped). Accepts every
   * status, including `completed`.
   */
  static rehydrate(props: ScheduleProps, liveRuns: readonly TaskRun[]): Schedule {
    return new Schedule(
      { ...props },
      liveRuns.filter((run) => run.isLive),
    );
  }

  get id(): string {
    return this.state.id;
  }
  get type(): TaskType {
    return this.state.payload.type;
  }
  get status(): ScheduleStatus {
    return this.state.status;
  }
  get timing(): Timing {
    return this.state.timing;
  }
  /** What the executor receives (003). Never logged. */
  get payload(): TaskPayload {
    return this.state.payload;
  }
  /** `maxAttempts` and `timeoutMs` for this schedule's runs (003). */
  get settings(): ExecutionSettings {
    return this.state.settings;
  }
  get idempotency(): ScheduleIdempotency | null {
    return this.state.idempotency;
  }
  get source(): SourceName | null {
    return this.state.source;
  }
  get originCorrelationId(): string {
    return this.state.originCorrelationId;
  }
  get version(): number {
    return this.state.version;
  }
  /** The runs lifecycle commands act on: `pending` and `retrying`. */
  get openRuns(): readonly TaskRun[] {
    return this.runs.filter((run) => run.isOpen);
  }
  /** Open runs plus the running one. */
  get liveRuns(): readonly TaskRun[] {
    return this.runs;
  }
  /** The run executing now, if any. At most one exists (FR-009, invariant I1). */
  get runningRun(): TaskRun | null {
    return this.runs.find((run) => run.isRunning) ?? null;
  }

  snapshot(): ScheduleProps {
    return { ...this.state };
  }

  // ---- lifecycle (FR-030–FR-034; research R8) ---------------------------------------------------

  /** `active` → `paused`. Runs are held unchanged and withdrawn from the scheduler (FR-031). */
  pause(now: Date): ScheduleChange {
    this.allow("pause", ["active"]);
    this.transition("paused", now);
    return { updatedRuns: [], newRuns: [], toHandOff: [], toWithdraw: [...this.openRuns] };
  }

  /**
   * `paused` → `active`, handling each held run against `now` (FR-032):
   * - due in the future: unchanged, handed off again at its time;
   * - one-off, late: due now, planned time unchanged;
   * - cron `retrying`, late: due now;
   * - cron `pending`, late: cancelled with `PAUSED`, and one new run at `next.at` (the first
   *   occurrence strictly after `now`), so a long pause never leaves a backlog.
   * `next` is needed only in the last case.
   */
  resume(now: Date, next?: { readonly at: Date; readonly runId: string }): ScheduleChange {
    this.allow("resume", ["paused"]);
    const updatedRuns: TaskRun[] = [];
    const newRuns: TaskRun[] = [];
    const toHandOff: TaskRun[] = [];
    const toWithdraw: TaskRun[] = [];
    const stillOpen: TaskRun[] = [];

    for (const run of this.openRuns) {
      const due = run.nextAttemptAt ?? run.scheduledAt;
      if (due.getTime() > now.getTime()) {
        toHandOff.push(run);
        stillOpen.push(run);
      } else if (this.state.timing.kind === "once" || run.status === "retrying") {
        run.dueNow(now);
        updatedRuns.push(run);
        toHandOff.push(run);
        stillOpen.push(run);
      } else {
        run.cancel("PAUSED", now);
        updatedRuns.push(run);
        toWithdraw.push(run);
        if (newRuns.length === 0) {
          // Unreachable for a schedule that was valid at creation: its cron fires forever.
          if (!next || next.at.getTime() <= now.getTime())
            throw new InvalidCronExpressionError("no future occurrence");
          const fresh = TaskRun.plan({
            id: next.runId,
            scheduleId: this.state.id,
            scheduledAt: next.at,
            now,
          });
          newRuns.push(fresh);
          toHandOff.push(fresh);
          stillOpen.push(fresh);
        }
      }
    }

    this.transition("active", now);
    this.runs = [...this.runs.filter((run) => run.isRunning), ...stillOpen];
    return { updatedRuns, newRuns, toHandOff, toWithdraw };
  }

  /**
   * `active` or `paused` → `cancelled`. Every open run is cancelled with `USER_CANCELLED` and
   * withdrawn (FR-033). A run that is executing is not open, so it is left to finish.
   */
  cancel(now: Date): ScheduleChange {
    this.allow("cancel", ["active", "paused"]);
    const cancelled = [...this.openRuns];
    for (const run of cancelled) run.cancel("USER_CANCELLED", now);
    this.transition("cancelled", now);
    this.runs = this.runs.filter((run) => run.isRunning);
    return { updatedRuns: cancelled, newRuns: [], toHandOff: [], toWithdraw: cancelled };
  }

  // ---- execution (003 data-model §1.3; research R3, R4) ------------------------------------------

  /**
   * Decides what a due delivery does, by the rules of data-model §1.3, in order:
   * 1–4 skip (schedule not active, run not open, another attempt, a stale hand-off), each with an
   * empty change;
   * 5 overlap on a recurring first attempt → the occurrence is cancelled (`OVERLAP_SKIPPED`);
   * 6 overlap on a retry → the retry is postponed by the backoff of its attempt count;
   * 7 a recurring first attempt later than the threshold under the `skip` policy → cancelled
   *   (`MISFIRE_SKIPPED`);
   * 8 claim: the run starts and a new attempt opens.
   * Rules 5, 7 and a recurring first-attempt claim also plan the next occurrence at `next.at`
   * (FR-013, FR-022), unless a live run already has that time.
   */
  beginAttempt(input: BeginAttemptInput): BeginAttemptDecision {
    const skip = (reason: SkipReason): BeginAttemptDecision => ({
      kind: "skip",
      reason,
      change: ScheduleChange.of({}),
    });
    if (this.state.status !== "active") return skip("schedule_not_active");
    const run = this.openRuns.find((candidate) => candidate.id === input.runId);
    if (!run) return skip("run_not_open");
    if (input.attempt !== run.nextAttemptNo) return skip("attempt_mismatch");
    const plannedAt = run.nextAttemptAt ?? run.scheduledAt;
    if (input.deliveryDueAt.getTime() < plannedAt.getTime()) return skip("stale_delivery");

    const { now, policy } = input;
    const recurring = this.state.timing.kind === "cron";
    const firstAttempt = input.attempt === 1;
    const running = this.runningRun;

    if (recurring && running) {
      if (firstAttempt) return this.skipOccurrence(run, "OVERLAP_SKIPPED", input);
      const delay = backoffDelayMs(
        run.attemptCount,
        { baseMs: policy.retryBaseDelayMs, maxMs: policy.retryMaxDelayMs },
        input.random,
      );
      const postponedTo = new Date(now.getTime() + delay);
      run.postpone(postponedTo, now);
      this.touch();
      return {
        kind: "postponed",
        at: postponedTo,
        runningRunId: running.id,
        change: ScheduleChange.of({ updatedRuns: [run], toHandOff: [run] }),
      };
    }

    const lateByMs = now.getTime() - run.scheduledAt.getTime();
    if (
      recurring &&
      firstAttempt &&
      policy.misfirePolicy === "skip" &&
      lateByMs > policy.misfireThresholdMs
    ) {
      return this.skipOccurrence(run, "MISFIRE_SKIPPED", input);
    }

    run.start(input.attempt, now);
    const attempt = AttemptRecord.start({
      id: input.attemptId,
      runId: run.id,
      attemptNo: input.attempt,
      dueAt: plannedAt,
      startedAt: now,
      correlationId: input.correlationId,
    });
    const next = recurring && firstAttempt ? this.planNext(input.next, now) : null;
    this.touch();
    return {
      kind: "claimed",
      run,
      attempt,
      next,
      change: ScheduleChange.of({
        updatedRuns: [run],
        newRuns: next ? [next] : [],
        toHandOff: next ? [next] : [],
        newAttempts: [attempt],
      }),
    };
  }

  /**
   * Resync repair (FR-028): an `active` recurring schedule with no `pending` run gets one at
   * `next.at` (computed from now by the caller). Anything else changes nothing (invariant I7).
   */
  ensureNextOccurrence(input: { readonly now: Date; readonly next: NextOccurrence }): ScheduleChange {
    if (this.state.status !== "active" || this.state.timing.kind !== "cron") return ScheduleChange.of({});
    const next = this.planNext(input.next, input.now);
    if (!next) return ScheduleChange.of({});
    this.touch();
    return ScheduleChange.of({ newRuns: [next], toHandOff: [next] });
  }

  /**
   * Records how an attempt ended (data-model §1.3 `finishAttempt` rules). Only the running run's
   * current, still-running attempt can be finished; anything else is `late`, with an empty change.
   * - success → run `success`;
   * - a permanent failure, or the last allowed attempt → run `failed`;
   * - a retryable failure with attempts left → run `retrying` at `now + backoff`: handed off while
   *   the schedule is active, held while paused, cancelled (`USER_CANCELLED`) if it was cancelled.
   * A one-off schedule whose run ended (success or failed) becomes `completed` from `active` or
   * `paused`; a `cancelled` schedule stays so.
   */
  finishAttempt(input: FinishAttemptInput): FinishDecision {
    const { attempt, now } = input;
    const run = this.runningRun;
    if (
      !run ||
      run.id !== attempt.runId ||
      run.attemptCount !== attempt.attemptNo ||
      attempt.outcome !== "running"
    ) {
      return { kind: "late", change: ScheduleChange.of({}) };
    }

    const outcome = input.outcome;
    let finished: AttemptRecord;
    let ended: RunEnding;
    if (outcome.kind === "success") {
      run.succeed(outcome.result, now);
      finished = AttemptRecord.finish(attempt, { at: now, outcome: "success" });
      ended = { runStatus: "success", retryAt: null, held: false };
    } else {
      finished = AttemptRecord.finish(attempt, { at: now, outcome: outcome.kind, error: outcome.error });
      ended = this.endFailedAttempt(run, outcome.error, input);
    }
    const { runStatus, retryAt, held } = ended;
    const toHandOff = runStatus === "retrying" && !held ? [run] : [];

    this.runs = this.runs.filter((live) => live.isLive);
    const runEnded = !run.isLive;
    const scheduleCompleted =
      runEnded &&
      this.state.timing.kind === "once" &&
      (this.state.status === "active" || this.state.status === "paused");
    if (scheduleCompleted) this.transition("completed", now);
    else this.touch();

    return {
      kind: "finished",
      run,
      attempt: finished,
      runStatus,
      retryAt,
      held,
      scheduleCompleted,
      change: ScheduleChange.of({ updatedRuns: [run], toHandOff, finishedAttempts: [finished] }),
    };
  }

  /**
   * Ends a `running` attempt whose worker was lost (research R9): `finishAttempt` with outcome
   * `stalled` and `RUN_STALLED` (retryable), so the failure matrix decides what follows. If the
   * run no longer holds that attempt as running — it finished, or another recoverer got there
   * first — the decision is `late`, with an empty change (FR-026).
   */
  recoverStalled(input: RecoverStalledInput): FinishDecision {
    return this.finishAttempt({
      ...input,
      outcome: {
        kind: "stalled",
        error: {
          code: RUN_ERROR_CODES.RUN_STALLED,
          message: "the attempt outlived its timeout and stall grace; its worker is presumed lost",
          retryable: true,
        },
      },
    });
  }

  /** The failure rows of the `finishAttempt` table: retry (handed off, held or cancelled) or fail. */
  private endFailedAttempt(run: TaskRun, error: RunError, input: FinishAttemptInput): RunEnding {
    const { now, policy } = input;
    if (!error.retryable || run.attemptCount >= this.state.settings.maxAttempts) {
      run.fail(error, now);
      return { runStatus: "failed", retryAt: null, held: false };
    }
    const delay = backoffDelayMs(
      run.attemptCount,
      { baseMs: policy.retryBaseDelayMs, maxMs: policy.retryMaxDelayMs },
      input.random,
    );
    const at = new Date(now.getTime() + delay);
    run.scheduleRetry(error, at, now);
    if (this.state.status === "cancelled") {
      run.cancel("USER_CANCELLED", now);
      return { runStatus: "cancelled", retryAt: null, held: false };
    }
    return { runStatus: "retrying", retryAt: at, held: this.state.status === "paused" };
  }

  /** Rules 5 and 7: the occurrence is cancelled without an attempt, and the next one planned. */
  private skipOccurrence(
    run: TaskRun,
    reason: "OVERLAP_SKIPPED" | "MISFIRE_SKIPPED",
    input: BeginAttemptInput,
  ): BeginAttemptDecision {
    run.cancel(reason, input.now);
    this.runs = this.runs.filter((live) => live.isLive);
    const next = this.planNext(input.next, input.now);
    this.touch();
    return {
      kind: "cancelled",
      reason,
      next,
      change: ScheduleChange.of({
        updatedRuns: [run],
        newRuns: next ? [next] : [],
        toHandOff: next ? [next] : [],
      }),
    };
  }

  /**
   * Plans the next occurrence as a `pending` run and adds it to the live runs, or returns null
   * when there is nothing to plan: no occurrence given, a live run already at that time (FR-022),
   * or a `pending` run already present (invariant I2).
   */
  private planNext(next: NextOccurrence | null, now: Date): TaskRun | null {
    if (!next) return null;
    const taken = this.runs.some(
      (live) => live.status === "pending" || live.scheduledAt.getTime() === next.at.getTime(),
    );
    if (taken) return null;
    const run = TaskRun.plan({ id: next.runId, scheduleId: this.state.id, scheduledAt: next.at, now });
    this.runs = [...this.runs, run];
    return run;
  }

  /** Any other action/status pair changes nothing and is refused (FR-034). */
  private allow(action: LifecycleAction, from: readonly ScheduleStatus[]): void {
    if (!from.includes(this.state.status)) throw new InvalidStateTransitionError(this.state.status, action);
  }

  /** A status change: bumps `version` and sets `updatedAt`. */
  private transition(status: ScheduleStatus, now: Date): void {
    this.state = { ...this.state, status, updatedAt: now, version: this.state.version + 1 };
  }

  /** A decision that changed runs or attempts but not the status: bumps `version` only (R3). */
  private touch(): void {
    this.state = { ...this.state, version: this.state.version + 1 };
  }
}
