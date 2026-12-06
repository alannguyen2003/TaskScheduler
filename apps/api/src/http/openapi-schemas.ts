import {
  createScheduleRequestSchemas,
  CronPreviewResponseSchema,
  DEFAULT_SCHEDULE_LIMITS,
  ErrorEnvelopeSchema,
  LivenessResponseSchema,
  pageSchema,
  ReadinessResponseSchema,
  RunErrorCode,
  RunViewSchema,
  ScheduleDetailSchema,
  ScheduleSummaryPageSchema,
  ScheduleSummarySchema,
  TaskResultSchemas,
  UPLOAD_FIELD,
  UploadFilesResponseSchema,
  type TaskType,
} from "@sta/contracts";
import { TASK_ERROR_CODES } from "@sta/domain";
import { z } from "zod";

/**
 * OpenAPI components generated from the `@sta/contracts` zod schemas (research R16), so the
 * documentation and the runtime validation share one source. Hand-written DTO classes are not used.
 * Request bodies are documented as accepted on input (`io: "input"`); refinements that JSON Schema
 * cannot express (path grammar, FORM_FILL cross-field rules) are described in
 * specs/002-schedule-api/contracts/task-payloads.md.
 */
const output = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: "openapi-3.0", unrepresentable: "any" });
const input = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: "openapi-3.0", io: "input", unrepresentable: "any" });

const requests = createScheduleRequestSchemas(DEFAULT_SCHEDULE_LIMITS);

/** The component that documents each task type's `result` (004 research R15). */
const RESULT_COMPONENTS = {
  FILE_READ: "FileReadResult",
  FILE_IMPORT: "FileImportResult",
  FORM_FILL: "FormFillResult",
  EMAIL: "EmailResult",
} as const satisfies Record<TaskType, string>;

const resultByType = Object.entries(RESULT_COMPONENTS)
  .map(([type, component]) => `${type} → ${component}`)
  .join(", ");

/**
 * The run item as served, with `result` and `lastError` described. Their shapes stay `z.json()`
 * and a plain error object (FR-036); the descriptions point at the per-type components.
 */
const DocumentedRunViewSchema = RunViewSchema.extend({
  result: RunViewSchema.shape.result.describe(
    `null until the run succeeds; then the task type's result, chosen by the schedule's type: ${resultByType} (see those components).`,
  ),
  lastError: RunViewSchema.shape.lastError.describe(
    "The last failure, or null. `code` is a RunErrorCode (see that component and the runs response for retryable codes).",
  ),
});

const RETRYABLE_CODES = RunErrorCode.options.filter((code) => TASK_ERROR_CODES[code]);
const PERMANENT_CODES = RunErrorCode.options.filter((code) => !TASK_ERROR_CODES[code]);

/**
 * The run-level error catalogue for the runs response (FR-005, SC-010): which codes are retried.
 * Built from the domain table, so it cannot drift from what the worker does.
 */
export const RUN_ERROR_CATALOGUE_DESCRIPTION =
  "lastError.code and attempts[].errorCode are RunErrorCode values. " +
  `Permanent (the run fails at once): ${PERMANENT_CODES.join(", ")}. ` +
  `Retryable (a new attempt while attempts remain): ${RETRYABLE_CODES.join(", ")}; ` +
  "a result over 64 KB is the one permanent EXECUTOR_ERROR.";

export const OPENAPI_SCHEMAS = {
  LivenessResponse: output(LivenessResponseSchema),
  ReadinessResponse: output(ReadinessResponseSchema),
  ErrorEnvelope: output(ErrorEnvelopeSchema),
  // 002-schedule-api
  CreateScheduleRequest: input(requests.create),
  PushScheduleRequest: input(requests.push),
  ScheduleSummary: output(ScheduleSummarySchema),
  ScheduleDetail: output(ScheduleDetailSchema),
  RunView: output(DocumentedRunViewSchema),
  ScheduleSummaryPage: output(ScheduleSummaryPageSchema),
  RunViewPage: output(pageSchema(DocumentedRunViewSchema)),
  // 004-task-handlers. A multipart body has no zod schema: multer parses it (research R12).
  UploadFilesRequest: {
    type: "object",
    required: [UPLOAD_FIELD],
    properties: {
      [UPLOAD_FIELD]: {
        type: "array",
        items: { type: "string", format: "binary" },
        minItems: 1,
        description: "1 to MAX_IMPORT_FILES files (.csv, .json or .txt), each at most MAX_UPLOAD_MB MiB.",
      },
    },
  },
  UploadFilesResponse: output(UploadFilesResponseSchema),
  FileReadResult: output(TaskResultSchemas.FILE_READ),
  FileImportResult: output(TaskResultSchemas.FILE_IMPORT),
  FormFillResult: output(TaskResultSchemas.FORM_FILL),
  EmailResult: output(TaskResultSchemas.EMAIL),
  RunErrorCode: { ...output(RunErrorCode), description: "Run-level error codes (FR-005)." },
  // 005-web-dashboard
  CronPreviewResponse: output(CronPreviewResponseSchema),
} as const;

export type OpenApiSchemaName = keyof typeof OPENAPI_SCHEMAS;

/** `{ $ref }` to one of the generated components, for `@ApiResponse({ schema })`. */
export const schemaRef = (name: OpenApiSchemaName) => ({ $ref: `#/components/schemas/${name}` });
