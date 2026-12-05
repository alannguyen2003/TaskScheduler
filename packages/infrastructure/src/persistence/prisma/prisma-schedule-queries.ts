import type {
  AttemptView,
  PageRequest,
  PageResult,
  RunSummary,
  RunView,
  ScheduleDetail,
  ScheduleFilter,
  ScheduleQueries,
  ScheduleSort,
  ScheduleSummary,
} from "@sta/application";
import type { JsonObject, JsonValue, RunError, RunStatus, ScheduleStatus, TaskType } from "@sta/domain";
import {
  Prisma,
  type PrismaClient,
  type RunAttempt as AttemptRow,
  type TaskRun as RunRow,
} from "./generated/client.js";
import { attemptFromRow as attemptRecordFromRow } from "./run-attempt.mapper.js";

/** One row of the summary query; column names are the SQL aliases below. */
interface SummaryRow {
  id: string;
  type: TaskType;
  status: ScheduleStatus;
  schedule_at: Date | null;
  cron_expr: string | null;
  timezone: string | null;
  source: string | null;
  idempotency_key: string | null;
  max_attempts: number;
  timeout_ms: number;
  created_at: Date;
  updated_at: Date;
  next_run_at: Date | null;
  last_run_id: string | null;
  last_run_status: RunStatus | null;
  last_run_scheduled_at: Date | null;
  last_run_finished_at: Date | null;
  payload?: JsonObject;
}

// Derived fields are computed when read, never stored (research R7):
// - next_run_at: earliest next_attempt_at of the open runs, only while the schedule is active;
// - last run: the latest run by (scheduled_at, id) that is not open; its finish time is the latest
//   attempt's, or the run's update time for a cancelled run without attempts.
const NEXT_RUN_JOIN = Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT min(r.next_attempt_at) AS next_attempt_at
    FROM task_runs r
    WHERE r.schedule_id = s.id AND r.status IN ('pending', 'retrying')
  ) nr ON true`;

const LAST_RUN_JOIN = Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT r.id, r.status, r.scheduled_at,
      COALESCE(
        (SELECT a.finished_at FROM run_attempts a WHERE a.run_id = r.id ORDER BY a.attempt_no DESC LIMIT 1),
        CASE WHEN r.status = 'cancelled' THEN r.updated_at END
      ) AS finished_at
    FROM task_runs r
    WHERE r.schedule_id = s.id AND r.status NOT IN ('pending', 'retrying')
    ORDER BY r.scheduled_at DESC, r.id DESC
    LIMIT 1
  ) lr ON true`;

const NEXT_RUN_AT = Prisma.sql`CASE WHEN s.status = 'active' THEN nr.next_attempt_at END`;

const SUMMARY_COLUMNS = Prisma.sql`
  s.id, s.type, s.status, s.schedule_at, s.cron_expr, s.timezone, s.source, s.idempotency_key,
  s.max_attempts, s.timeout_ms, s.created_at, s.updated_at,
  ${NEXT_RUN_AT} AS next_run_at,
  lr.id AS last_run_id, lr.status AS last_run_status,
  lr.scheduled_at AS last_run_scheduled_at, lr.finished_at AS last_run_finished_at`;

/** The only ORDER BY clauses the query can use: never built from caller input. */
const ORDER_BY: Readonly<Record<ScheduleSort, Prisma.Sql>> = {
  "-createdAt": Prisma.sql`ORDER BY s.created_at DESC, s.id DESC`,
  createdAt: Prisma.sql`ORDER BY s.created_at ASC, s.id ASC`,
  nextRunAt: Prisma.sql`ORDER BY next_run_at ASC NULLS LAST, s.id ASC`,
  "-nextRunAt": Prisma.sql`ORDER BY next_run_at DESC NULLS LAST, s.id DESC`,
};

function whereClause(filter: ScheduleFilter): Prisma.Sql {
  const conditions: Prisma.Sql[] = [];
  if (filter.status !== undefined)
    conditions.push(Prisma.sql`s.status = CAST(${filter.status} AS schedule_status)`);
  if (filter.type !== undefined) conditions.push(Prisma.sql`s.type = CAST(${filter.type} AS task_type)`);
  if (filter.source !== undefined) conditions.push(Prisma.sql`s.source = ${filter.source}`);
  if (filter.lastRunStatus !== undefined) {
    conditions.push(Prisma.sql`lr.status = CAST(${filter.lastRunStatus} AS run_status)`);
  }
  return conditions.length === 0 ? Prisma.empty : Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}`;
}

function summaryFromRow(row: SummaryRow): ScheduleSummary {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    timing:
      row.schedule_at !== null
        ? { kind: "once", scheduleAt: row.schedule_at }
        : { kind: "cron", cronExpr: row.cron_expr ?? "", timezone: row.timezone ?? "" },
    source: row.source,
    idempotencyKey: row.idempotency_key,
    maxAttempts: row.max_attempts,
    timeoutMs: row.timeout_ms,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    nextRunAt: row.next_run_at,
    lastRun:
      row.last_run_id !== null && row.last_run_status !== null && row.last_run_scheduled_at !== null
        ? {
            id: row.last_run_id,
            status: row.last_run_status,
            scheduledAt: row.last_run_scheduled_at,
            finishedAt: row.last_run_finished_at,
          }
        : null,
  };
}

function runSummaryFromRow(row: RunRow): RunSummary {
  return {
    id: row.id,
    scheduledAt: row.scheduledAt,
    nextAttemptAt: row.nextAttemptAt,
    status: row.status,
    attemptCount: row.attemptCount,
    result: row.result as JsonValue | null,
    lastError: row.lastError as RunError | null,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** The read view of an attempt: the stored record without its identity and error message. */
function attemptFromRow(row: AttemptRow): AttemptView {
  const { attemptNo, dueAt, startedAt, finishedAt, lagMs, outcome, errorCode, correlationId } =
    attemptRecordFromRow(row);
  return { attemptNo, dueAt, startedAt, finishedAt, lagMs, outcome, errorCode, correlationId };
}

const RUN_ORDER = [{ scheduledAt: "desc" }, { id: "desc" }] as const;

/**
 * `ScheduleQueries` on PostgreSQL (research R7): raw SQL with `LEFT JOIN LATERAL` for the derived
 * fields, every value bound as a parameter, `ORDER BY` from a whitelist.
 */
export class PrismaScheduleQueries implements ScheduleQueries {
  constructor(private readonly prisma: PrismaClient) {}

  async list(
    filter: ScheduleFilter,
    sort: ScheduleSort,
    page: PageRequest,
  ): Promise<PageResult<ScheduleSummary>> {
    const where = whereClause(filter);
    const offset = (page.page - 1) * page.pageSize;
    const rows = await this.prisma.$queryRaw<SummaryRow[]>`
      SELECT ${SUMMARY_COLUMNS}
      FROM schedules s ${NEXT_RUN_JOIN} ${LAST_RUN_JOIN}
      ${where}
      ${ORDER_BY[sort]}
      LIMIT ${page.pageSize} OFFSET ${offset}`;
    // The last-run join is only needed to count when the filter uses it.
    const countJoin = filter.lastRunStatus !== undefined ? LAST_RUN_JOIN : Prisma.empty;
    const [count] = await this.prisma.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM schedules s ${countJoin} ${where}`;
    return { items: rows.map(summaryFromRow), total: count?.total ?? 0 };
  }

  async detail(id: string): Promise<ScheduleDetail | null> {
    const [row] = await this.prisma.$queryRaw<SummaryRow[]>`
      SELECT ${SUMMARY_COLUMNS}, s.payload
      FROM schedules s ${NEXT_RUN_JOIN} ${LAST_RUN_JOIN}
      WHERE s.id = CAST(${id} AS uuid)`;
    if (!row) return null;
    const latest = await this.prisma.taskRun.findMany({
      where: { scheduleId: id },
      orderBy: [...RUN_ORDER],
      take: 5,
    });
    return {
      ...summaryFromRow(row),
      payload: row.payload ?? {},
      latestRuns: latest.map(runSummaryFromRow),
    };
  }

  async runs(scheduleId: string, page: PageRequest): Promise<PageResult<RunView> | null> {
    const exists = await this.prisma.schedule.findUnique({ where: { id: scheduleId }, select: { id: true } });
    if (!exists) return null;
    const [total, rows] = await Promise.all([
      this.prisma.taskRun.count({ where: { scheduleId } }),
      this.prisma.taskRun.findMany({
        where: { scheduleId },
        orderBy: [...RUN_ORDER],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
        include: { attempts: { orderBy: { attemptNo: "asc" } } },
      }),
    ]);
    return {
      items: rows.map((row) => ({ ...runSummaryFromRow(row), attempts: row.attempts.map(attemptFromRow) })),
      total,
    };
  }
}
