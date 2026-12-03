import { ReadinessResponseSchema, type EngineName, type ReadinessResponse } from "@sta/contracts";
import { ApiError } from "./api-error";
import { request } from "./http-client";

export type Readiness =
  | { readonly ready: true; readonly engine: EngineName; readonly checks: ReadinessResponse["checks"] }
  | { readonly ready: false; readonly down: readonly string[] };

/** `GET /ready`. A 503 is a valid answer ("not ready"), not a failure (research R13). */
export async function getReadiness(): Promise<Readiness> {
  try {
    const body = await request("/ready", ReadinessResponseSchema);
    return { ready: true, engine: body.checks.engine.name, checks: body.checks };
  } catch (error) {
    if (error instanceof ApiError && error.status === 503 && error.code === "SERVICE_UNAVAILABLE") {
      return {
        ready: false,
        down: (error.details ?? []).map((detail) => detail.path.replace(/^checks\./, "")),
      };
    }
    throw error;
  }
}
