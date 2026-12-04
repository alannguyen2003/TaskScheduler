import {
  createScheduleRequestSchemas,
  DEFAULT_SCHEDULE_LIMITS,
  ErrorEnvelopeSchema,
  LivenessResponseSchema,
  ReadinessResponseSchema,
  RunViewPageSchema,
  RunViewSchema,
  ScheduleDetailSchema,
  ScheduleSummaryPageSchema,
  ScheduleSummarySchema,
} from "@sta/contracts";
import { z } from "zod";

/**
 * OpenAPI components generated from the `@sta/contracts` zod schemas (research R16), so the
 * documentation and the runtime validation share one source. Hand-written DTO classes are not used.
 * Request bodies are documented as accepted on input (`io: "input"`); refinements that JSON Schema
 * cannot express (path grammar, FORM_FILL cross-field rules) are described in
 * specs/002-schedule-api/contracts/task-payloads.md.
 */
const output = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: "openapi-3.0", unrepresentable: "any" });
const input = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: "openapi-3.0", io: "input", unrepresentable: "any" });

const requests = createScheduleRequestSchemas(DEFAULT_SCHEDULE_LIMITS);

export const OPENAPI_SCHEMAS = {
  LivenessResponse: output(LivenessResponseSchema),
  ReadinessResponse: output(ReadinessResponseSchema),
  ErrorEnvelope: output(ErrorEnvelopeSchema),
  // 002-schedule-api
  CreateScheduleRequest: input(requests.create),
  PushScheduleRequest: input(requests.push),
  ScheduleSummary: output(ScheduleSummarySchema),
  ScheduleDetail: output(ScheduleDetailSchema),
  RunView: output(RunViewSchema),
  ScheduleSummaryPage: output(ScheduleSummaryPageSchema),
  RunViewPage: output(RunViewPageSchema),
} as const;

export type OpenApiSchemaName = keyof typeof OPENAPI_SCHEMAS;

/** `{ $ref }` to one of the generated components, for `@ApiResponse({ schema })`. */
export const schemaRef = (name: OpenApiSchemaName) => ({ $ref: `#/components/schemas/${name}` });
