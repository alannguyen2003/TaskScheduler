import { TaskRun, type JsonValue, type RunError } from "@sta/domain";
import { Prisma, type TaskRun as TaskRunRow } from "./generated/client.js";

/** A nullable JSON column: SQL NULL is written with `Prisma.DbNull`, never a JSON `null`. */
export function toNullableJson(
  value: JsonValue | RunError | null,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
}

/** Row → entity. Stored rows are trusted: they were validated when written. */
export function taskRunFromRow(row: TaskRunRow): TaskRun {
  return TaskRun.rehydrate({
    id: row.id,
    scheduleId: row.scheduleId,
    scheduledAt: row.scheduledAt,
    nextAttemptAt: row.nextAttemptAt,
    status: row.status,
    attemptCount: row.attemptCount,
    result: row.result as JsonValue | null,
    lastError: row.lastError as RunError | null,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
  });
}

/** Entity → insert data. */
export function taskRunToRow(run: TaskRun): Prisma.TaskRunCreateManyInput {
  const props = run.snapshot();
  return {
    id: props.id,
    scheduleId: props.scheduleId,
    scheduledAt: props.scheduledAt,
    nextAttemptAt: props.nextAttemptAt,
    status: props.status,
    attemptCount: props.attemptCount,
    result: toNullableJson(props.result),
    lastError: toNullableJson(props.lastError),
    cancelReason: props.cancelReason,
    version: props.version,
    createdAt: props.createdAt,
    updatedAt: props.updatedAt,
  };
}

/** The columns a state change may touch (the planned time and identity never change). */
export function taskRunChanges(run: TaskRun): Prisma.TaskRunUpdateManyMutationInput {
  const props = run.snapshot();
  return {
    status: props.status,
    nextAttemptAt: props.nextAttemptAt,
    attemptCount: props.attemptCount,
    result: toNullableJson(props.result),
    lastError: toNullableJson(props.lastError),
    cancelReason: props.cancelReason,
    version: props.version,
    updatedAt: props.updatedAt,
  };
}
