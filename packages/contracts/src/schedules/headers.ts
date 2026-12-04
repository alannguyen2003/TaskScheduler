/** Optional on `POST /api/schedules`; the push body carries `idempotencyKey` instead (FR-015). */
export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";

/** `true` when a create or push answers with an existing schedule, else `false` (research R3). */
export const IDEMPOTENT_REPLAYED_HEADER = "Idempotent-Replayed";
