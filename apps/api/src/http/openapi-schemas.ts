import { ErrorEnvelopeSchema, LivenessResponseSchema, ReadinessResponseSchema } from "@sta/contracts";
import { z } from "zod";

/**
 * OpenAPI components generated from the `@sta/contracts` zod schemas (research R16), so the
 * documentation and the runtime validation share one source. Hand-written DTO classes are not used.
 */
export const OPENAPI_SCHEMAS = {
  LivenessResponse: z.toJSONSchema(LivenessResponseSchema, { target: "openapi-3.0" }),
  ReadinessResponse: z.toJSONSchema(ReadinessResponseSchema, { target: "openapi-3.0" }),
  ErrorEnvelope: z.toJSONSchema(ErrorEnvelopeSchema, { target: "openapi-3.0" }),
} as const;

export type OpenApiSchemaName = keyof typeof OPENAPI_SCHEMAS;

/** `{ $ref }` to one of the generated components, for `@ApiResponse({ schema })`. */
export const schemaRef = (name: OpenApiSchemaName) => ({ $ref: `#/components/schemas/${name}` });
