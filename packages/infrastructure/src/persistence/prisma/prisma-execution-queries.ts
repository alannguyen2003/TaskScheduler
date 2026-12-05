import type { ExecutionQueries, HandOffCandidate, StalledCandidate } from "@sta/application";
import type { PrismaClient } from "./generated/client.js";
import { attemptFromRow } from "./run-attempt.mapper.js";

interface StalledRow {
  readonly scheduleId: string;
  readonly attemptId: string;
}

/**
 * `ExecutionQueries` on PostgreSQL (003 data-model §2.2). The run filters lead with `status`, so
 * they use `task_runs_status_next_attempt_at_idx`; the current attempt is found through
 * `run_attempts_run_id_attempt_no_key` (data-model §3.2). Times come from the caller's clock.
 */
export class PrismaExecutionQueries implements ExecutionQueries {
  constructor(private readonly prisma: PrismaClient) {}

  async findDueForHandOff(
    until: Date,
    afterRunId: string | null,
    limit: number,
  ): Promise<HandOffCandidate[]> {
    return this.prisma.$queryRaw<HandOffCandidate[]>`
      SELECT r.schedule_id::text AS "scheduleId", r.id::text AS "runId",
             r.attempt_count + 1 AS attempt, r.next_attempt_at AS "dueAt",
             s.origin_correlation_id AS "originCorrelationId"
      FROM task_runs r
      JOIN schedules s ON s.id = r.schedule_id
      WHERE r.status IN ('pending', 'retrying')
        AND r.next_attempt_at <= ${until}
        AND s.status = 'active'
        AND (${afterRunId}::uuid IS NULL OR r.id > ${afterRunId}::uuid)
      ORDER BY r.id
      LIMIT ${limit}`;
  }

  async findStalled(now: Date, graceMs: number, limit: number): Promise<StalledCandidate[]> {
    const rows = await this.prisma.$queryRaw<StalledRow[]>`
      SELECT r.schedule_id::text AS "scheduleId", a.id::text AS "attemptId"
      FROM task_runs r
      JOIN schedules s ON s.id = r.schedule_id
      JOIN run_attempts a ON a.run_id = r.id AND a.attempt_no = r.attempt_count
      WHERE r.status = 'running'
        AND a.outcome = 'running'
        AND a.started_at < ${now}::timestamptz - (s.timeout_ms + ${graceMs}::int) * interval '1 millisecond'
      ORDER BY r.id
      LIMIT ${limit}`;
    if (rows.length === 0) return [];
    const attempts = await this.prisma.runAttempt.findMany({
      where: { id: { in: rows.map((row) => row.attemptId) } },
    });
    const byId = new Map(attempts.map((attempt) => [attempt.id, attemptFromRow(attempt)]));
    return rows.flatMap((row) => {
      const attempt = byId.get(row.attemptId);
      return attempt ? [{ scheduleId: row.scheduleId, attempt }] : [];
    });
  }

  async findActiveCronWithoutPending(limit: number): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id::text AS id
      FROM schedules s
      WHERE s.status = 'active'
        AND s.cron_expr IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM task_runs r WHERE r.schedule_id = s.id AND r.status = 'pending'
        )
      ORDER BY s.id
      LIMIT ${limit}`;
    return rows.map((row) => row.id);
  }
}
