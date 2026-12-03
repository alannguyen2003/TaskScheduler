/** DI token for the map from `DomainError.code` to HTTP status (FR-029). */
export const DOMAIN_ERROR_STATUS = Symbol("DOMAIN_ERROR_STATUS");

/**
 * The single place where business-rule error codes become HTTP statuses. Empty in feature 001;
 * later features add entries here (e.g. `SCHEDULE_NOT_FOUND: 404`) without touching the filter.
 */
export const DOMAIN_ERROR_STATUS_MAP: Readonly<Record<string, number>> = Object.freeze({});
