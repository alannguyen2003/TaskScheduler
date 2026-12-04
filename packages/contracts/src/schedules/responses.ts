import { z } from "zod";
import { AttemptOutcome, CancelReason, RunStatus, ScheduleStatus, TaskType } from "./enums.js";

// Response bodies of the schedule endpoints (contracts/http-api.openapi.yaml). Every time is an
// ISO-8601 UTC string with milliseconds, as `Date.prototype.toISOString()` writes it (FR-040).

const UtcTimestamp = z.iso.datetime();

export const TimingSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("once"), scheduleAt: UtcTimestamp }),
  z.strictObject({ kind: z.literal("cron"), cronExpr: z.string(), timezone: z.string() }),
]);
export type Timing = z.infer<typeof TimingSchema>;

export const LastRunSchema = z
  .strictObject({
    id: z.uuid(),
    status: RunStatus,
    scheduledAt: UtcTimestamp,
    finishedAt: UtcTimestamp.nullable(),
  })
  .nullable();
export type LastRun = z.infer<typeof LastRunSchema>;

export const ScheduleSummarySchema = z.strictObject({
  id: z.uuid(),
  type: TaskType,
  status: ScheduleStatus,
  timing: TimingSchema,
  source: z.string().nullable(),
  idempotencyKey: z.string().nullable(),
  maxAttempts: z.int(),
  timeoutMs: z.int(),
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
  /** Earliest due time of a pending/retrying run while `active`; `null` otherwise (FR-025). */
  nextRunAt: UtcTimestamp.nullable(),
  lastRun: LastRunSchema,
});
export type ScheduleSummary = z.infer<typeof ScheduleSummarySchema>;

export const RunErrorSchema = z.strictObject({
  code: z.string(),
  message: z.string(),
  retryable: z.boolean(),
});

export const RunSummarySchema = z.strictObject({
  id: z.uuid(),
  scheduledAt: UtcTimestamp,
  nextAttemptAt: UtcTimestamp.nullable(),
  status: RunStatus,
  attemptCount: z.int().min(0),
  result: z.json().nullable(),
  lastError: RunErrorSchema.nullable(),
  cancelReason: CancelReason.nullable(),
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
});
export type RunSummary = z.infer<typeof RunSummarySchema>;

export const AttemptViewSchema = z.strictObject({
  attemptNo: z.int().min(1),
  dueAt: UtcTimestamp,
  startedAt: UtcTimestamp,
  finishedAt: UtcTimestamp.nullable(),
  lagMs: z.int().nullable(),
  outcome: AttemptOutcome,
  errorCode: z.string().nullable(),
  correlationId: z.string(),
});
export type AttemptView = z.infer<typeof AttemptViewSchema>;

export const RunViewSchema = RunSummarySchema.extend({
  /** Ordered by `attemptNo`; empty until feature 003 executes runs. */
  attempts: z.array(AttemptViewSchema),
});
export type RunView = z.infer<typeof RunViewSchema>;

export const ScheduleDetailSchema = ScheduleSummarySchema.extend({
  /** The stored payload, with defaults applied. */
  payload: z.record(z.string(), z.json()),
  latestRuns: z.array(RunSummarySchema).max(5),
});
export type ScheduleDetail = z.infer<typeof ScheduleDetailSchema>;

/** `{ items, page, pageSize, total }`; a page past the end is empty with the right total. */
export const pageSchema = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    items: z.array(item),
    page: z.int().min(1),
    pageSize: z.int().min(1).max(100),
    total: z.int().min(0),
  });

export const ScheduleSummaryPageSchema = pageSchema(ScheduleSummarySchema);
export type ScheduleSummaryPage = z.infer<typeof ScheduleSummaryPageSchema>;

export const RunViewPageSchema = pageSchema(RunViewSchema);
export type RunViewPage = z.infer<typeof RunViewPageSchema>;
