import type { AttemptRecord } from "@sta/domain";
import type { Prisma, RunAttempt as AttemptRow } from "./generated/client.js";

/** Row → record. Stored rows are trusted: they were validated when written. */
export function attemptFromRow(row: AttemptRow): AttemptRecord {
  return {
    id: row.id,
    runId: row.runId,
    attemptNo: row.attemptNo,
    dueAt: row.dueAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    lagMs: row.lagMs,
    outcome: row.outcome,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    correlationId: row.correlationId,
  };
}

/** Record → insert data (a claim). */
export function attemptToRow(attempt: AttemptRecord): Prisma.RunAttemptCreateManyInput {
  return {
    id: attempt.id,
    runId: attempt.runId,
    attemptNo: attempt.attemptNo,
    correlationId: attempt.correlationId,
    dueAt: attempt.dueAt,
    startedAt: attempt.startedAt,
    finishedAt: attempt.finishedAt,
    lagMs: attempt.lagMs,
    outcome: attempt.outcome,
    errorCode: attempt.errorCode,
    errorMessage: attempt.errorMessage,
  };
}

/** The columns finishing an attempt touches (identity, numbering and start never change). */
export function attemptFinishChanges(attempt: AttemptRecord): Prisma.RunAttemptUpdateManyMutationInput {
  return {
    finishedAt: attempt.finishedAt,
    outcome: attempt.outcome,
    errorCode: attempt.errorCode,
    errorMessage: attempt.errorMessage,
  };
}
