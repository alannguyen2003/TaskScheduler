import type { ScheduleDraft } from "@sta/application";
import { IdempotencyKeySchema, PushEnvelopeSchema, type ScheduleRequestSchemas } from "@sta/contracts";
import { isTaskType, UnsupportedTaskTypeError, type JsonObject, type TaskType } from "@sta/domain";
import { z } from "zod";

/** A create or push body must be a JSON object (step 1 of the OpenAPI validation order). */
const BodySchema = z.record(z.string(), z.json(), { error: "must be a JSON object" });

const TypeFieldSchema = z.looseObject({
  type: z.string({ error: (issue) => (issue.input === undefined ? "is required" : "must be a string") }),
});

const IdempotencyKeyHeaderSchema = z.object({ "Idempotency-Key": IdempotencyKeySchema });

interface ParsedTiming {
  readonly scheduleAt?: Date | undefined;
  readonly cronExpr?: string | undefined;
  readonly timezone?: string | undefined;
}

interface ParsedRequest extends ParsedTiming {
  readonly type: TaskType;
  readonly payload: unknown;
  readonly maxAttempts?: number | undefined;
  readonly timeoutMs?: number | undefined;
}

function toDraft(request: ParsedRequest): ScheduleDraft {
  return {
    type: request.type,
    payload: request.payload,
    timing:
      request.scheduleAt !== undefined
        ? { scheduleAt: request.scheduleAt }
        : { cronExpr: request.cronExpr ?? "", timezone: request.timezone },
    maxAttempts: request.maxAttempts,
    timeoutMs: request.timeoutMs,
  };
}

export interface PushEnvelopeParts {
  readonly idempotencyKey: string;
  readonly source: string;
  /** The body without `idempotencyKey`: the input of the request fingerprint (research R3). */
  readonly rawRequest: JsonObject;
}

/**
 * Parses create and push requests with the contracts schemas (research R2, R3). It only parses and
 * maps: the order "key lookup before validation" is the use case's, which calls `createDraft` /
 * `pushDraft` lazily. A missing or non-string `type` is a `VALIDATION_ERROR`; an unknown one is
 * `UNSUPPORTED_TASK_TYPE`, before the per-type schema runs.
 */
export class ScheduleRequestParser {
  constructor(private readonly schemas: ScheduleRequestSchemas) {}

  body(body: unknown): JsonObject {
    return BodySchema.parse(body);
  }

  idempotencyKeyHeader(value: string | undefined): string | undefined {
    return value === undefined
      ? undefined
      : IdempotencyKeyHeaderSchema.parse({ "Idempotency-Key": value })["Idempotency-Key"];
  }

  createDraft(body: JsonObject): ScheduleDraft {
    return toDraft(this.schemas.createByType[this.taskType(body)].parse(body));
  }

  pushEnvelope(body: JsonObject): PushEnvelopeParts {
    const { idempotencyKey, source } = PushEnvelopeSchema.parse(body);
    const { idempotencyKey: _key, ...rawRequest } = body;
    return { idempotencyKey, source, rawRequest };
  }

  pushDraft(body: JsonObject): ScheduleDraft {
    return toDraft(this.schemas.pushByType[this.taskType(body)].parse(body));
  }

  private taskType(body: JsonObject): TaskType {
    const { type } = TypeFieldSchema.parse(body);
    if (!isTaskType(type)) throw new UnsupportedTaskTypeError(type);
    return type;
  }
}
