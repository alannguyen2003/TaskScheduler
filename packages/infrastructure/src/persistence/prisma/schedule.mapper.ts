import {
  Schedule,
  type IdempotencyKey,
  type JsonObject,
  type RequestFingerprint,
  type SourceName,
  type TaskRun,
  type Timing,
} from "@sta/domain";
import type { Prisma, Schedule as ScheduleRow } from "./generated/client.js";

function timingFromRow(row: ScheduleRow): Timing {
  if (row.scheduleAt !== null) return { kind: "once", at: row.scheduleAt };
  if (row.cronExpr !== null && row.timezone !== null) {
    return { kind: "cron", expr: row.cronExpr, timezone: row.timezone };
  }
  // Unreachable while the CHECK constraints of 0001_schedules hold.
  throw new Error(`Schedule ${row.id} has no timing`);
}

/**
 * Row → aggregate. Stored rows are trusted (validated when written), so the payload is not
 * re-validated: a later change of the rules or of MAX_IMPORT_FILES must not make it unreadable.
 */
export function scheduleFromRow(row: ScheduleRow, openRuns: readonly TaskRun[]): Schedule {
  return Schedule.rehydrate(
    {
      id: row.id,
      payload: { type: row.type, value: row.payload as JsonObject },
      timing: timingFromRow(row),
      status: row.status,
      settings: { maxAttempts: row.maxAttempts, timeoutMs: row.timeoutMs },
      idempotency:
        row.idempotencyKey !== null && row.requestFingerprint !== null
          ? {
              key: row.idempotencyKey as IdempotencyKey,
              fingerprint: row.requestFingerprint as RequestFingerprint,
            }
          : null,
      source: row.source as SourceName | null,
      originCorrelationId: row.originCorrelationId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      version: row.version,
    },
    openRuns,
  );
}

/** Aggregate → insert data (without its runs). */
export function scheduleToRow(schedule: Schedule): Prisma.ScheduleCreateManyInput {
  const props = schedule.snapshot();
  return {
    id: props.id,
    type: props.payload.type,
    payload: props.payload.value,
    scheduleAt: props.timing.kind === "once" ? props.timing.at : null,
    cronExpr: props.timing.kind === "cron" ? props.timing.expr : null,
    timezone: props.timing.kind === "cron" ? props.timing.timezone : null,
    status: props.status,
    maxAttempts: props.settings.maxAttempts,
    timeoutMs: props.settings.timeoutMs,
    idempotencyKey: props.idempotency?.key ?? null,
    requestFingerprint: props.idempotency?.fingerprint ?? null,
    source: props.source,
    originCorrelationId: props.originCorrelationId,
    version: props.version,
    createdAt: props.createdAt,
    updatedAt: props.updatedAt,
  };
}
