import {
  ConcurrentModificationError,
  IdempotencyKeyTakenError,
  type SaveResult,
  type ScheduleRepository,
} from "@sta/application";
import { OPEN_RUN_STATUSES, type Schedule, type ScheduleChange, type TaskRun } from "@sta/domain";
import { Prisma, type PrismaClient } from "./generated/client.js";
import { scheduleFromRow, scheduleToRow } from "./schedule.mapper.js";
import { taskRunChanges, taskRunFromRow, taskRunToRow } from "./task-run.mapper.js";

const openRuns = { where: { status: { in: [...OPEN_RUN_STATUSES] } } } satisfies Prisma.Schedule$runsArgs;

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * `ScheduleRepository` on PostgreSQL (research R6). Each call is one transaction; every guarding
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
    const row = await this.prisma.schedule.findUnique({ where: { id }, include: { runs: openRuns } });
    return row ? scheduleFromRow(row, row.runs.map(taskRunFromRow)) : null;
  }

  async findByIdempotencyKey(key: string): Promise<Schedule | null> {
    const row = await this.prisma.schedule.findUnique({
      where: { idempotencyKey: key },
      include: { runs: openRuns },
    });
    return row ? scheduleFromRow(row, row.runs.map(taskRunFromRow)) : null;
  }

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
          where: { id: run.id, status: { in: [...OPEN_RUN_STATUSES] } },
          data: taskRunChanges(run),
        });
        if (result.count === 0) skippedRunIds.push(run.id);
      }
      if (change.newRuns.length > 0) {
        await tx.taskRun.createMany({ data: change.newRuns.map(taskRunToRow) });
      }
      return { skippedRunIds };
    });
  }
}
