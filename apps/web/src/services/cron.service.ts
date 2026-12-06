import { CronPreviewResponseSchema, type CronPreviewResponse } from "@sta/contracts";
import { request } from "./http-client";

/** `GET /api/cron-preview` (005 research R1): the description and the next `count` times. */
export function previewCron(cronExpr: string, timezone: string, count = 5): Promise<CronPreviewResponse> {
  const query = new URLSearchParams({ cronExpr, timezone, count: String(count) });
  return request(`/api/cron-preview?${query.toString()}`, CronPreviewResponseSchema);
}
