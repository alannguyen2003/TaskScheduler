import { InvalidStateTransitionError } from "./errors.js";

export const ATTEMPT_OUTCOMES = ["running", "success", "failed", "timeout", "stalled"] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];
export type FinishedOutcome = Exclude<AttemptOutcome, "running">;

/**
 * One try of a run, as the read side shows it (002 data-model §1.4). `dueAt` is what
 * Constitution VI calls `scheduledAt` (003 data-model §1.5).
 */
export interface RunAttempt {
  readonly attemptNo: number;
  readonly dueAt: Date;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly lagMs: number | null;
  readonly outcome: AttemptOutcome;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly correlationId: string;
}

/** An attempt as execution writes it (003): the read shape plus its stored identity. */
export interface AttemptRecord extends RunAttempt {
  readonly id: string;
  readonly runId: string;
}

export interface StartAttemptInput {
  readonly id: string;
  readonly runId: string;
  readonly attemptNo: number;
  /** The run's planned time for attempt 1, its planned retry time for later attempts. */
  readonly dueAt: Date;
  readonly startedAt: Date;
  readonly correlationId: string;
}

export interface FinishAttemptInput {
  readonly at: Date;
  readonly outcome: FinishedOutcome;
  readonly error?: { readonly code: string; readonly message: string };
}

/** Attempt records are immutable values; each step returns a new one. */
export const AttemptRecord = {
  /** A new attempt with outcome `running`. `lagMs` may be negative under clock skew (kept as is). */
  start(input: StartAttemptInput): AttemptRecord {
    return {
      id: input.id,
      runId: input.runId,
      attemptNo: input.attemptNo,
      dueAt: input.dueAt,
      startedAt: input.startedAt,
      finishedAt: null,
      lagMs: input.startedAt.getTime() - input.dueAt.getTime(),
      outcome: "running",
      errorCode: null,
      errorMessage: null,
      correlationId: input.correlationId,
    };
  },

  /** Ends a running attempt. `finishedAt` is never before `startedAt` (invariant I8). */
  finish(attempt: AttemptRecord, input: FinishAttemptInput): AttemptRecord {
    if (attempt.outcome !== "running") throw new InvalidStateTransitionError(attempt.outcome, "finish");
    const at = Math.max(input.at.getTime(), attempt.startedAt.getTime());
    return {
      ...attempt,
      finishedAt: new Date(at),
      outcome: input.outcome,
      errorCode: input.error?.code ?? null,
      errorMessage: input.error?.message ?? null,
    };
  },
};
