import { z } from "zod";

/** Stable HTTP error codes. Later features add values (docs/api-contract.md §5). */
export const ErrorCode = z.enum([
  "VALIDATION_ERROR",
  "NOT_FOUND",
  "PAYLOAD_TOO_LARGE",
  "SERVICE_UNAVAILABLE",
  "INTERNAL_ERROR",
  // 002-schedule-api (research R10)
  "UNSUPPORTED_TASK_TYPE",
  "INVALID_CRON_EXPRESSION",
  "SCHEDULE_IN_PAST",
  "SCHEDULE_NOT_FOUND",
  "INVALID_STATE_TRANSITION",
  "IDEMPOTENCY_KEY_CONFLICT",
  // 004-task-handlers (contracts/http-files.md)
  "UNSUPPORTED_FILE_TYPE",
]);

/** The codes that existed before feature 002 (used by the api's error-map completeness test). */
export const FOUNDATION_ERROR_CODES: readonly ErrorCode[] = [
  "VALIDATION_ERROR",
  "NOT_FOUND",
  "PAYLOAD_TOO_LARGE",
  "SERVICE_UNAVAILABLE",
  "INTERNAL_ERROR",
];
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorDetailSchema = z.strictObject({
  path: z.string(),
  message: z.string(),
});
export type ErrorDetail = z.infer<typeof ErrorDetailSchema>;

/** The single shape of every API error (Constitution VI; FR-028). */
export const ErrorEnvelopeSchema = z.strictObject({
  error: z.strictObject({
    code: ErrorCode,
    message: z.string(),
    details: z.array(ErrorDetailSchema).min(1).optional(),
    correlationId: z.string(),
  }),
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;
