/** Request/response header carrying the correlation id (FR-021). */
export const CORRELATION_ID_HEADER = "X-Correlation-Id";

/** A caller-supplied correlation id is reused only if it matches; otherwise a new one is generated. */
export const CORRELATION_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
