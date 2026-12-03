import { Controller, Get, Inject, Res } from "@nestjs/common";
import { ApiResponse, ApiTags } from "@nestjs/swagger";
import { CheckReadiness } from "@sta/application";
import type { ErrorDetail, LivenessResponse, ReadinessResponse } from "@sta/contracts";
import type { Response } from "express";
import { schemaRef } from "../http/openapi-schemas.js";
import { ServiceUnavailableError } from "../http/service-unavailable.error.js";

/** Liveness and readiness probes, at the root, outside the `/api` path (FR-016–FR-020). */
@ApiTags("system")
@Controller()
export class HealthController {
  constructor(@Inject(CheckReadiness) private readonly checkReadiness: CheckReadiness) {}

  /** Never touches a dependency: answers whenever the process can serve HTTP. */
  @Get("health")
  @ApiResponse({ status: 200, description: "Process is alive.", schema: schemaRef("LivenessResponse") })
  liveness(@Res({ passthrough: true }) res: Response): LivenessResponse {
    res.setHeader("Cache-Control", "no-store");
    return { status: "ok" };
  }

  @Get("ready")
  @ApiResponse({ status: 200, description: "All checks are ok.", schema: schemaRef("ReadinessResponse") })
  @ApiResponse({
    status: 503,
    description: "At least one check is down; details list only the failing checks.",
    schema: schemaRef("ErrorEnvelope"),
  })
  async readiness(@Res({ passthrough: true }) res: Response): Promise<ReadinessResponse> {
    // Set before evaluating, so the 503 written by the exception filter carries it too.
    res.setHeader("Cache-Control", "no-store");
    const result = await this.checkReadiness.execute();
    const database = result.checks.database ?? "down";
    const engine = result.checks.engine ?? "down";

    if (!result.ready) {
      const details: ErrorDetail[] = [];
      if (database === "down") details.push({ path: "checks.database", message: "down" });
      if (engine === "down")
        details.push({ path: "checks.engine", message: `down (engine: ${result.engine})` });
      throw new ServiceUnavailableError(details);
    }
    return { status: "ready", checks: { database, engine: { name: result.engine, status: engine } } };
  }
}
