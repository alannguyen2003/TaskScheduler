import { z } from "zod";
import { strict } from "./payloads.js";
import { CronExprSchema, TimezoneSchema } from "./requests.js";

// `GET /api/cron-preview` (005 contracts/http-cron-preview.md).

/** The query string: the same cron and timezone rules as create. Unknown parameters are refused. */
export const CronPreviewQuerySchema = strict({
  cronExpr: CronExprSchema,
  timezone: TimezoneSchema.optional(),
  count: z.coerce.number().int().min(1).max(10).default(5),
});
export type CronPreviewQuery = z.infer<typeof CronPreviewQuerySchema>;

/** `200` body: a plain-words description and `count` UTC instants, strictly increasing. */
export const CronPreviewResponseSchema = z.strictObject({
  cronExpr: z.string(),
  timezone: z.string(),
  description: z.string().min(1),
  occurrences: z.array(z.iso.datetime()),
});
export type CronPreviewResponse = z.infer<typeof CronPreviewResponseSchema>;
