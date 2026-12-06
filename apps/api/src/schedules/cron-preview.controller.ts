import { Controller, Get, Inject, Query, Res } from "@nestjs/common";
import { ApiQuery, ApiResponse, ApiTags } from "@nestjs/swagger";
import { PreviewCron } from "@sta/application";
import { CronPreviewQuerySchema, type CronPreviewQuery, type CronPreviewResponse } from "@sta/contracts";
import type { Response } from "express";
import { API_PREFIX } from "../http/api-prefix.js";
import { schemaRef } from "../http/openapi-schemas.js";
import { ZodValidationPipe } from "../http/zod-validation.pipe.js";
import { presentCronPreview } from "./presenters.js";

/**
 * The cron preview (005 research R1): a read-only answer from the calculator schedule creation
 * uses. Parse, call one use case, present (Constitution II).
 */
@ApiTags("schedules")
@Controller(`${API_PREFIX}/cron-preview`)
export class CronPreviewController {
  constructor(@Inject(PreviewCron) private readonly previewCron: PreviewCron) {}

  @Get()
  @ApiQuery({ name: "cronExpr", required: true, type: String, description: "5 fields, 1–100 characters." })
  @ApiQuery({
    name: "timezone",
    required: false,
    type: String,
    description: "IANA name; default DEFAULT_TIMEZONE.",
  })
  @ApiQuery({ name: "count", required: false, type: Number, description: "1–10; default 5." })
  @ApiResponse({
    status: 200,
    description:
      "The description and the next `count` occurrences (UTC, strictly increasing). occurrences[0] is the " +
      "nextRunAt POST /api/schedules would assign at the same instant. Not cacheable.",
    schema: schemaRef("CronPreviewResponse"),
  })
  @ApiResponse({
    status: 400,
    description:
      "VALIDATION_ERROR (missing or malformed parameter, unknown parameter, bad timezone, count out of range) " +
      "or INVALID_CRON_EXPRESSION (details: syntax | no future occurrence), as on create.",
    schema: schemaRef("ErrorEnvelope"),
  })
  preview(
    @Query(new ZodValidationPipe(CronPreviewQuerySchema)) query: CronPreviewQuery,
    @Res({ passthrough: true }) res: Response,
  ): CronPreviewResponse {
    res.setHeader("Cache-Control", "no-store");
    return presentCronPreview(this.previewCron.execute(query));
  }
}
