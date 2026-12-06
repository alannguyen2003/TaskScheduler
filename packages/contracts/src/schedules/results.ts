import { z } from "zod";
import type { TaskType } from "./enums.js";

// Task results and run errors (specs/004-task-handlers/contracts/task-results.md).

/**
 * Every code a run's `lastError` and an attempt's `errorCode` can hold (FR-005): the task
 * handlers' codes plus 003's system codes. The domain's `TASK_ERROR_CODES` holds the same set and
 * whether each is retryable; apps/api's payload-catalogue test keeps the two equal.
 */
export const RunErrorCode = z.enum([
  "FILE_NOT_FOUND",
  "FILE_ACCESS_DENIED",
  "FILE_TOO_LARGE",
  "PARSE_ERROR",
  "TEMPLATE_FIELD_MISSING",
  "TEMPLATE_FIELD_INVALID",
  "MAIL_SEND_FAILED",
  "MAIL_REJECTED",
  "EXECUTOR_ERROR",
  "TASK_TIMEOUT",
  "RUN_STALLED",
]);
export type RunErrorCode = z.infer<typeof RunErrorCode>;

const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, { error: "must be 64 lowercase hex characters" });

/** `FILE_READ` result (FR-011): a run's `result` for a successful file read. */
export const FileReadResultSchema = z.strictObject({
  /** The payload's path, as given. */
  path: z.string().min(1),
  sizeBytes: z.int().min(0),
  /** From the extension; `application/octet-stream` when unknown. */
  mimeType: z.string().min(1),
  /** A last line without a line break counts; an empty file gives 0. */
  lineCount: z.int().min(0),
  /** SHA-256 of the raw bytes. */
  sha256: Sha256Hex,
  /** At most `previewChars` code points, decoded with the payload's `encoding`. */
  preview: z.string(),
});
export type FileReadResult = z.infer<typeof FileReadResultSchema>;

/** `FORM_FILL` result (FR-028): the template's output filled with the data. */
export const FormFillResultSchema = z.strictObject({
  /** Any JSON: whole-string placeholders keep their value's type. */
  output: z.json(),
});
export type FormFillResult = z.infer<typeof FormFillResultSchema>;

/** `EMAIL` result (FR-030): what the server accepted. A partial refusal is still a success. */
export const EmailResultSchema = z.strictObject({
  /** The message's `Message-ID`, angle brackets included (research R11). */
  messageId: z.string().regex(/^<[^<>\s]+@[^<>\s]+>$/, { error: "must be a Message-ID such as <id@host>" }),
  /** Address strings, `to`, `cc` and `bcc` together. */
  accepted: z.array(z.string().min(1)),
  rejected: z.array(z.string().min(1)),
});
export type EmailResult = z.infer<typeof EmailResultSchema>;

const ImportedFileEntrySchema = z.strictObject({
  /** The reference or path exactly as the payload gave it. */
  ref: z.string().min(1),
  status: z.literal("imported"),
  rows: z.int().min(0),
});

const FailedFileEntrySchema = z.strictObject({
  ref: z.string().min(1),
  status: z.literal("failed"),
  error: z.strictObject({ code: RunErrorCode, message: z.string().max(500) }),
});

/**
 * `FILE_IMPORT` result (FR-022): per-file outcomes in payload order. There is a result only when
 * at least one file was imported; otherwise the run fails (FR-023).
 */
export const FileImportResultSchema = z
  .strictObject({
    total: z.int().min(1),
    succeeded: z.int().min(1),
    failed: z.int().min(0),
    rowsImported: z.int().min(0),
    files: z.array(z.discriminatedUnion("status", [ImportedFileEntrySchema, FailedFileEntrySchema])).min(1),
  })
  .superRefine((result, ctx) => {
    const imported = result.files.filter((file) => file.status === "imported");
    const rows = imported.reduce((sum, file) => sum + file.rows, 0);
    if (result.files.length !== result.total)
      ctx.addIssue({ code: "custom", message: "total must count files" });
    if (imported.length !== result.succeeded || result.total - imported.length !== result.failed)
      ctx.addIssue({ code: "custom", message: "succeeded and failed must count file statuses" });
    if (rows !== result.rowsImported)
      ctx.addIssue({ code: "custom", message: "rowsImported must sum the rows" });
  });
export type FileImportResult = z.infer<typeof FileImportResultSchema>;

/**
 * Each task type's result schema, for documentation (OpenAPI, README; research R15). The runs
 * response keeps `result: z.json()`, so its shape does not depend on these.
 */
export const TaskResultSchemas = Object.freeze({
  FILE_READ: FileReadResultSchema,
  FILE_IMPORT: FileImportResultSchema,
  FORM_FILL: FormFillResultSchema,
  EMAIL: EmailResultSchema,
} as const satisfies Record<TaskType, z.ZodType>);
