import {
  ConcurrentModificationError,
  IdempotencyKeyTakenError,
  type SaveResult,
  type ScheduleRepository,
} from "@sta/application";
import { OPEN_RUN_STATUSES, type Schedule, type ScheduleChange, type TaskRun } from "@sta/domain";
import { Prisma, type PrismaClient } from "./generated/client.js";
import { attemptFinishChanges, attemptToRow } from "./run-attempt.mapper.js";
import { scheduleFromRow, scheduleToRow } from "./schedule.mapper.js";
import { taskRunChanges, taskRunFromRow, taskRunToRow } from "./task-run.mapper.js";

/** The runs an aggregate holds: open ones and the one executing (003 research R3). */
const liveRuns = {
  where: { status: { in: [...OPEN_RUN_STATUSES, "running"] } },
} satisfies Prisma.Schedule$runsArgs;

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * `ScheduleRepository` on PostgreSQL (002 research R6, 003 research R3). Each call is one transaction; every guarding
 * write is conditional on the state it was decided from (Constitution III). Timestamps come from
 * the entities, never from database defaults.
 */
export class PrismaScheduleRepository implements ScheduleRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async insert(schedule: Schedule, firstRun: TaskRun): Promise<void> {
    try {
      await this.prisma.$transaction([
        this.prisma.schedule.create({ data: scheduleToRow(schedule) }),
        this.prisma.taskRun.create({ data: taskRunToRow(firstRun) }),
      ]);
    } catch (error) {
      const key = schedule.idempotency?.key;
      // A unique violation on a new schedule can only be its idempotency key (UNIQUE
      // (schedule_id, scheduled_at) cannot clash for a new id). Confirm through the key itself
      // rather than by parsing driver-specific error metadata.
      if (key !== undefined && isUniqueViolation(error)) {
        const holder = await this.prisma.schedule.findUnique({
          where: { idempotencyKey: key },
          select: { id: true },
        });
        if (holder && holder.id !== schedule.id) throw new IdempotencyKeyTakenError(key);
      }
      throw error;
    }
  }

  async findById(id: string): Promise<Schedule | null> {
    const row = await this.prisma.schedule.findUnique({ where: { id }, include: { runs: liveRuns } });
    return row ? scheduleFromRow(row, row.runs.map(taskRunFromRow)) : null;
  }

  async findByIdempotencyKey(key: string): Promise<Schedule | null> {
    const row = await this.prisma.schedule.findUnique({
      where: { idempotencyKey: key },
      include: { runs: liveRuns },
    });
    return row ? scheduleFromRow(row, row.runs.map(taskRunFromRow)) : null;
  }

  async findByRunId(runId: string): Promise<Schedule | null> {
    const run = await this.prisma.taskRun.findUnique({ where: { id: runId }, select: { scheduleId: true } });
    return run ? this.findById(run.scheduleId) : null;
  }

  /**
   * Write order (003 data-model §3.3): the schedule, run updates, run inserts, attempt inserts,
   * attempt updates. Updates come before inserts so the partial unique indexes on `task_runs`
   * never see two pending or two running runs mid-transaction.
   */
  save(schedule: Schedule, change: ScheduleChange, expectedVersion: number): Promise<SaveResult> {
    const props = schedule.snapshot();
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.schedule.updateMany({
        where: { id: props.id, version: expectedVersion },
        data: { status: props.status, updatedAt: props.updatedAt, version: props.version },
      });
      if (updated.count === 0) throw new ConcurrentModificationError(props.id);

      const skippedRunIds: string[] = [];
      for (const run of change.updatedRuns) {
        const result = await tx.taskRun.updateMany({
          where: { id: run.id, version: run.loadedVersion },
          data: taskRunChanges(run),
        });
        if (result.count === 0) skippedRunIds.push(run.id);
      }
      if (change.newRuns.length > 0) {
        await tx.taskRun.createMany({ data: change.newRuns.map(taskRunToRow) });
      }
      const newAttempts = change.newAttempts ?? [];
      if (newAttempts.length > 0) {
        await tx.runAttempt.createMany({ data: newAttempts.map(attemptToRow) });
      }
      for (const attempt of change.finishedAttempts ?? []) {
        await tx.runAttempt.updateMany({ where: { id: attempt.id }, data: attemptFinishChanges(attempt) });
      }
      return { skippedRunIds };
    });
  }
}
