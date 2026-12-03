import type { PipeTransform } from "@nestjs/common";
import type { z } from "zod";

/**
 * Validates and parses a request part with a `@sta/contracts` schema (FR-030). On invalid input it
 * throws the `ZodError` itself; `AllExceptionsFilter` maps it to 400 `VALIDATION_ERROR` with one
 * detail per issue. Feature 002 controllers use it, e.g.
 * `@Body(new ZodValidationPipe(CreateScheduleSchema)) body: CreateSchedule`.
 */
export class ZodValidationPipe<TSchema extends z.ZodType> implements PipeTransform<
  unknown,
  z.output<TSchema>
> {
  constructor(private readonly schema: TSchema) {}

  transform(value: unknown): z.output<TSchema> {
    return this.schema.parse(value);
  }
}
