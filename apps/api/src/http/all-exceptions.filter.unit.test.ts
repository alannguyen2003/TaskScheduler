import type { ArgumentsHost } from "@nestjs/common";
import { InMemoryLogger } from "@sta/application/testing";
import { ErrorEnvelopeSchema } from "@sta/contracts";
import { AlsCorrelationContext } from "@sta/infrastructure";
import { describe, expect, it } from "vitest";
import { AllExceptionsFilter } from "./all-exceptions.filter.js";
import { ServiceUnavailableError } from "./service-unavailable.error.js";

function fakeHttp(method = "GET", path = "/thing") {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    headers: new Map<string, string>([["x-correlation-id", "from-header"]]),
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
    getHeader(name: string) {
      return this.headers.get(name.toLowerCase());
    },
  };
  const req = { method, path, originalUrl: path };
  const host = {
    switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }),
  } as unknown as ArgumentsHost;
  return { res, host };
}

function setup(statusMap: Readonly<Record<string, number>> = {}) {
  const logger = new InMemoryLogger();
  const context = new AlsCorrelationContext();
  const filter = new AllExceptionsFilter(logger, context, statusMap);
  return { logger, context, filter };
}

describe("AllExceptionsFilter (core)", () => {
  it("maps ServiceUnavailableError to 503 SERVICE_UNAVAILABLE with its details", () => {
    const { filter, context } = setup();
    const { res, host } = fakeHttp();

    context.run("corr-503", () =>
      filter.catch(new ServiceUnavailableError([{ path: "checks.database", message: "down" }]), host),
    );

    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({
      error: {
        code: "SERVICE_UNAVAILABLE",
        message: "Service is not ready",
        details: [{ path: "checks.database", message: "down" }],
        correlationId: "corr-503",
      },
    });
  });

  it("maps an unknown error to 500 INTERNAL_ERROR with a generic message and logs the full error", () => {
    const { filter, context, logger } = setup();
    const { res, host } = fakeHttp("POST", "/boom");

    context.run("corr-500", () => filter.catch(new TypeError("secret internals"), host));

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({
      error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred", correlationId: "corr-500" },
    });
    expect(JSON.stringify(res.body)).not.toContain("secret internals");

    const [logged] = logger.byEvent("http.unhandled_error");
    expect(logged?.level).toBe("error");
    expect(logged?.fields).toMatchObject({ method: "POST", path: "/boom" });
    expect(logged?.fields.err).toBeInstanceOf(TypeError);
  });

  it("uses the correlation context's id, falling back to the response header outside a context", () => {
    const { filter } = setup();
    const { res, host } = fakeHttp();

    filter.catch(new Error("no context here"), host);

    expect((res.body as { error: { correlationId: string } }).error.correlationId).toBe("from-header");
  });

  it("always produces a body that matches ErrorEnvelopeSchema", () => {
    const { filter, context } = setup();
    for (const error of [
      new Error("x"),
      new ServiceUnavailableError([{ path: "checks.engine", message: "down" }]),
    ]) {
      const { res, host } = fakeHttp();
      context.run("corr", () => filter.catch(error, host));

      expect(ErrorEnvelopeSchema.safeParse(res.body).success).toBe(true);
    }
  });
});
