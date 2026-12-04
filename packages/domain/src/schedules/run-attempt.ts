export const ATTEMPT_OUTCOMES = ["running", "success", "failed", "timeout", "stalled"] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];

/** One try of a run (data-model §1.4). Created and changed by feature 003; read only in 002. */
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
