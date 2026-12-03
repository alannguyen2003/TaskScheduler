// T086 — written before the implementation (T090).
import { InMemoryLogger } from "@sta/application/testing";
import { ErrorEnvelopeSchema } from "@sta/contracts";
import { AlsCorrelationContext } from "@sta/infrastructure";
import type { ArgumentsHost } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { z, ZodError } from "zod";
import { AllExceptionsFilter } from "./all-exceptions.filter.js";
import { ZodValidationPipe } from "./zod-validation.pipe.js";

const schema = z.strictObject({ name: z.string().min(1), retries: z.coerce.number().int().min(0) });

describe("ZodValidationPipe (feature 002 controllers; FR-030)", () => {
  it("returns the parsed (coerced) value", () => {
    const pipe = new ZodValidationPipe(schema);

    expect(pipe.transform({ name: "nightly", retries: "3" })).toEqual({ name: "nightly", retries: 3 });
  });

  it("throws a ZodError on invalid input, which the filter maps to 400 VALIDATION_ERROR", () => {
    const pipe = new ZodValidationPipe(schema);

    let thrown: unknown;
    try {
      pipe.transform({ name: "", retries: -1, extra: true });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ZodError);

    const res = {
      statusCode: 0,
      body: undefined as unknown,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: unknown) {
        this.body = body;
        return this;
      },
      getHeader: () => "corr-pipe",
    };
    const host = {
      switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: "POST", path: "/x" }) }),
    } as unknown as ArgumentsHost;
    new AllExceptionsFilter(new InMemoryLogger(), new AlsCorrelationContext(), {}).catch(thrown, host);

    expect(res.statusCode).toBe(400);
    const { error } = ErrorEnvelopeSchema.parse(res.body);
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.details?.map((detail) => detail.path).sort()).toEqual(["", "name", "retries"]);
  });
});
