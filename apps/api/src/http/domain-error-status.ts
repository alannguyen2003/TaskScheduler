/** DI token for the map from `DomainError.code` to HTTP status (FR-029). */
export const DOMAIN_ERROR_STATUS = Symbol("DOMAIN_ERROR_STATUS");

/**
 * The single place where business-rule error codes become HTTP statuses. Features add entries here
 * without touching the filter. Application-level signals (`IdempotencyKeyTakenError`,
 * `ConcurrentModificationError`) are handled inside the use cases and are deliberately absent: if
 * one ever escaped it would be a bug, answered as 500 (002 research R10).
 */
export const DOMAIN_ERROR_STATUS_MAP: Readonly<Record<string, number>> = Object.freeze({
  // 002-schedule-api
  VALIDATION_ERROR: 400, // InvalidPayloadError (domain invariants, key/source format)
  UNSUPPORTED_TASK_TYPE: 400,
  INVALID_CRON_EXPRESSION: 400,
  SCHEDULE_IN_PAST: 400,
  SCHEDULE_NOT_FOUND: 404,
  INVALID_STATE_TRANSITION: 409,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  // 004-task-handlers (contracts/http-files.md); InvalidUploadError is VALIDATION_ERROR above
  UNSUPPORTED_FILE_TYPE: 415,
  PAYLOAD_TOO_LARGE: 413, // UploadTooLargeError
});
