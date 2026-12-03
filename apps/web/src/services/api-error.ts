import type { ErrorDetail } from "@sta/contracts";

/**
 * The one client-side error type (FR-032). `code` is a server ErrorCode, or one of the
 * client-only codes `NETWORK_ERROR` (no response) and `UNKNOWN_ERROR` (non-envelope body).
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: readonly ErrorDetail[] | undefined = undefined,
    readonly correlationId: string | undefined = undefined,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
