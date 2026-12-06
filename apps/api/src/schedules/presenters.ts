import type {
  AttemptView as AttemptModel,
  CronPreview,
  Page,
  RunSummary as RunSummaryModel,
  RunView as RunViewModel,
  ScheduleDetail as ScheduleDetailModel,
  ScheduleSummary as ScheduleSummaryModel,
} from "@sta/application";
import type {
  AttemptView,
  CronPreviewResponse,
  RunSummary,
  RunView,
  ScheduleDetail,
  ScheduleSummary,
} from "@sta/contracts";

// Read models → contracts response types (research R9). Times become ISO-8601 UTC strings.

const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => (date === null ? null : date.toISOString());

export function presentSummary(summary: ScheduleSummaryModel): ScheduleSummary {
  return {
    id: summary.id,
    type: summary.type,
    status: summary.status,
    timing:
      summary.timing.kind === "once"
        ? { kind: "once", scheduleAt: iso(summary.timing.scheduleAt) }
        : { kind: "cron", cronExpr: summary.timing.cronExpr, timezone: summary.timing.timezone },
    source: summary.source,
    idempotencyKey: summary.idempotencyKey,
    maxAttempts: summary.maxAttempts,
    timeoutMs: summary.timeoutMs,
    createdAt: iso(summary.createdAt),
    updatedAt: iso(summary.updatedAt),
    nextRunAt: isoOrNull(summary.nextRunAt),
    lastRun:
      summary.lastRun === null
        ? null
        : {
            id: summary.lastRun.id,
            status: summary.lastRun.status,
            scheduledAt: iso(summary.lastRun.scheduledAt),
            finishedAt: isoOrNull(summary.lastRun.finishedAt),
          },
  };
}

export function presentRunSummary(run: RunSummaryModel): RunSummary {
  return {
    id: run.id,
    scheduledAt: iso(run.scheduledAt),
    nextAttemptAt: isoOrNull(run.nextAttemptAt),
    status: run.status,
    attemptCount: run.attemptCount,
    result: run.result,
    lastError: run.lastError === null ? null : { ...run.lastError },
    cancelReason: run.cancelReason,
    createdAt: iso(run.createdAt),
    updatedAt: iso(run.updatedAt),
  };
}

function presentAttempt(attempt: AttemptModel): AttemptView {
  return {
    attemptNo: attempt.attemptNo,
    dueAt: iso(attempt.dueAt),
    startedAt: iso(attempt.startedAt),
    finishedAt: isoOrNull(attempt.finishedAt),
    lagMs: attempt.lagMs,
    outcome: attempt.outcome,
    errorCode: attempt.errorCode,
    correlationId: attempt.correlationId,
  };
}

export function presentRunView(run: RunViewModel): RunView {
  return { ...presentRunSummary(run), attempts: run.attempts.map(presentAttempt) };
}

export function presentDetail(detail: ScheduleDetailModel): ScheduleDetail {
  return {
    ...presentSummary(detail),
    payload: detail.payload,
    latestRuns: detail.latestRuns.map(presentRunSummary),
  };
}

export function presentPage<T, U>(page: Page<T>, present: (item: T) => U) {
  return { items: page.items.map(present), page: page.page, pageSize: page.pageSize, total: page.total };
}

/** 005: the cron preview, with ISO-8601 UTC instants. */
export function presentCronPreview(preview: CronPreview): CronPreviewResponse {
  return {
    cronExpr: preview.cronExpr,
    timezone: preview.timezone,
    description: preview.description,
    occurrences: preview.occurrences.map(iso),
  };
}
