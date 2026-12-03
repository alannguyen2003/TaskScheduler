import type { ErrorDetail } from "@sta/contracts";

/** Raised by `/ready` when a dependency check is down; mapped to 503 SERVICE_UNAVAILABLE (FR-019). */
export class ServiceUnavailableError extends Error {
  constructor(readonly details: readonly ErrorDetail[]) {
    super("Service is not ready");
    this.name = "ServiceUnavailableError";
  }
}
