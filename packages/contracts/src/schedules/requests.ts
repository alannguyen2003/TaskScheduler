import { z } from "zod";
import { RunStatus, ScheduleStatus, TaskType } from "./enums.js";
import { createPayloadSchemas, DEFAULT_SCHEDULE_LIMITS, strict, type ScheduleLimits } from "./payloads.js";

export { DEFAULT_SCHEDULE_LIMITS, type ScheduleLimits } from "./payloads.js";

/** `:id` path parameter of every `/api/schedules/:id…` route (FR-028). */
export const ScheduleIdParamSchema = z.strictObject({
  id: z.uuid({ error: "must be a UUID" }),
});
export type ScheduleIdParam = z.infer<typeof ScheduleIdParamSchema>;

// ---- idempotency (FR-015, FR-016) ---------------------------------------------------------------

const ALLOWED = "letters, digits, '-', '_', '.', ':'";

/** The `Idempotency-Key` header of create, and `idempotencyKey` in a push body. */
export const IdempotencyKeySchema = z
  .string({ error: "is required" })
  .regex(/^[A-Za-z0-9._:-]{1,128}$/, { error: `must be 1–128 characters: ${ALLOWED}` });

/** `source` in a push body: the name of the pushing system. */
export const SourceNameSchema = z
  .string({ error: "is required" })
  .regex(/^[A-Za-z0-9._:-]{1,64}$/, { error: `must be 1–64 characters: ${ALLOWED}` });

/**
 * Read first from a push body, before the idempotency lookup (research R3). Other fields are
 * ignored here and validated later, only if the key is new.
 */
export const PushEnvelopeSchema = z.object({
  idempotencyKey: IdempotencyKeySchema,
  source: SourceNameSchema,
});
export type PushEnvelope = z.infer<typeof PushEnvelopeSchema>;

// ---- timing and settings -----------------------------------------------------------------------

function isIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** An IANA timezone name, as create and the cron preview accept it. */
export const TimezoneSchema = z.string().refine(isIanaTimezone, { error: "must be an IANA timezone name" });

/** A 5-field cron expression of 1–100 characters (create and the cron preview). */
export const CronExprSchema = z
  .string()
  .min(1)
  .max(100)
  .refine((expr) => expr.trim().split(/\s+/).length === 5, {
    error: "must have exactly 5 fields: minute hour day-of-month month day-of-week",
  });

const timingAndSettings = {
  /** ISO-8601 with `Z` or an offset; normalized to a UTC `Date` (FR-040). */
  scheduleAt: z.iso
    .datetime({ offset: true, error: "must be an ISO-8601 date-time with Z or an offset" })
    .transform((value) => new Date(value))
    .optional(),
  cronExpr: CronExprSchema.optional(),
  timezone: TimezoneSchema.optional(),
  maxAttempts: z.int().min(1).max(10).optional(),
  timeoutMs: z.int().min(1000).max(300_000).optional(),
};

/** Exactly one timing; a timezone only with a cron expression (FR-001, FR-003). */
function timingRules(value: Record<string, unknown>, ctx: z.RefinementCtx): void {
  const hasOnce = value.scheduleAt !== undefined;
  const hasCron = value.cronExpr !== undefined;
  if (hasOnce === hasCron) {
    ctx.addIssue({ code: "custom", path: [], message: "exactly one of scheduleAt or cronExpr is required" });
  }
  if (value.timezone !== undefined && !hasCron) {
    ctx.addIssue({ code: "custom", path: ["timezone"], message: "is only allowed with cronExpr" });
  }
}

const isObject = (payload: { value: unknown }) =>
  typeof payload.value === "object" && payload.value !== null && !Array.isArray(payload.value);

type TaskTypeName = z.infer<typeof TaskType>;

function requestSchemasFor<const Extra extends z.ZodRawShape>(limits: ScheduleLimits, extra: Extra) {
  const payloads = createPayloadSchemas(limits);
  const schemaFor = <T extends TaskTypeName>(type: T) =>
    strict({ type: z.literal(type), payload: payloads[type], ...timingAndSettings, ...extra }).superRefine(
      (value, ctx) => timingRules(value, ctx),
      { when: isObject },
    );
  return {
    FILE_READ: schemaFor("FILE_READ"),
    FILE_IMPORT: schemaFor("FILE_IMPORT"),
    FORM_FILL: schemaFor("FORM_FILL"),
    EMAIL: schemaFor("EMAIL"),
  };
}

/**
 * The create and push request schemas, built from the runtime limits (research R2): the api builds
 * them once from configuration; the web app (005) uses `DEFAULT_SCHEDULE_LIMITS`. `byType` gives
 * the schema of one task type (the api checks `type` first, for `UNSUPPORTED_TASK_TYPE`); `create`
 * and `push` are the discriminated unions of all four.
 */
export function createScheduleRequestSchemas(limits: ScheduleLimits = DEFAULT_SCHEDULE_LIMITS) {
  const createByType = requestSchemasFor(limits, {});
  const pushByType = requestSchemasFor(limits, {
    idempotencyKey: IdempotencyKeySchema,
    source: SourceNameSchema,
  });
  return {
    createByType,
    pushByType,
    create: z.discriminatedUnion("type", [
      createByType.FILE_READ,
      createByType.FILE_IMPORT,
      createByType.FORM_FILL,
      createByType.EMAIL,
    ]),
    push: z.discriminatedUnion("type", [
      pushByType.FILE_READ,
      pushByType.FILE_IMPORT,
      pushByType.FORM_FILL,
      pushByType.EMAIL,
    ]),
  };
}

export type ScheduleRequestSchemas = ReturnType<typeof createScheduleRequestSchemas>;
export type CreateScheduleRequest = z.infer<ScheduleRequestSchemas["create"]>;
export type PushScheduleRequest = z.infer<ScheduleRequestSchemas["push"]>;

// ---- queries (FR-024, FR-027) ------------------------------------------------------------------

const pageParams = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const ScheduleSort = z.enum(["createdAt", "-createdAt", "nextRunAt", "-nextRunAt"]);
export type ScheduleSort = z.infer<typeof ScheduleSort>;

/** `GET /api/schedules` query string. Unknown parameters are refused. */
export const ListSchedulesQuerySchema = strict({
  status: ScheduleStatus.optional(),
  type: TaskType.optional(),
  source: SourceNameSchema.optional(),
  lastRunStatus: RunStatus.optional(),
  sort: ScheduleSort.default("-createdAt"),
  ...pageParams,
});
export type ListSchedulesQuery = z.infer<typeof ListSchedulesQuerySchema>;

/** `GET /api/schedules/:id/runs` query string. */
export const ListRunsQuerySchema = strict(pageParams);
export type ListRunsQuery = z.infer<typeof ListRunsQuerySchema>;
