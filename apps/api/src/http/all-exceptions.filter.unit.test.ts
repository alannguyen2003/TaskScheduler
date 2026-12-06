import {
  BadGatewayException,
  HttpException,
  BadRequestException,
  NotFoundException,
  type ArgumentsHost,
} from "@nestjs/common";
import { DomainError } from "@sta/domain";
import { z } from "zod";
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

// T085 — the full mapping, in research R7's order (US6, FR-028–FR-030).
class ScheduleMissingError extends DomainError {
  readonly code = "NOT_FOUND";
}
class UnmappedRuleError extends DomainError {
  readonly code = "SOME_RULE_BROKEN";
}

/** Runs the filter on `error` inside a correlation scope and returns status + parsed envelope. */
function mapped(
  error: unknown,
  statusMap: Readonly<Record<string, number>> = {},
  method = "GET",
  path = "/thing",
) {
  const { filter, context, logger } = setup(statusMap);
  const { res, host } = fakeHttp(method, path);
  context.run("corr-map", () => filter.catch(error, host));
  const envelope = ErrorEnvelopeSchema.parse(res.body);
  return { status: res.statusCode, error: envelope.error, logger };
}

describe("AllExceptionsFilter (mapping, T085)", () => {
  it("maps an unmatched route (NotFoundException) to 404 NOT_FOUND naming method and path", () => {
    const { status, error } = mapped(new NotFoundException("Cannot GET /nope"), {}, "GET", "/nope");

    expect(status).toBe(404);
    expect(error).toMatchObject({ code: "NOT_FOUND", message: "Route GET /nope not found" });
  });

  it("maps a malformed JSON body to 400 VALIDATION_ERROR", () => {
    const parseError = Object.assign(new SyntaxError("Unexpected token b"), {
      type: "entity.parse.failed",
      status: 400,
    });
    const { status, error } = mapped(parseError, {}, "POST", "/nope");

    expect(status).toBe(400);
    expect(error).toMatchObject({ code: "VALIDATION_ERROR", message: "Request body is not valid JSON" });
    expect(JSON.stringify(error)).not.toContain("Unexpected token");
  });

  it("maps an oversized body to 413 PAYLOAD_TOO_LARGE", () => {
    const tooLarge = Object.assign(new Error("request entity too large"), {
      type: "entity.too.large",
      status: 413,
    });
    const { status, error } = mapped(tooLarge, {}, "POST", "/nope");

    expect(status).toBe(413);
    expect(error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("maps a ZodError to 400 VALIDATION_ERROR with one detail per issue (dotted paths, [n] indices)", () => {
    const schema = z.strictObject({
      name: z.string().min(1, "Name is required"),
      payload: z.strictObject({ to: z.array(z.email("Invalid email")) }),
    });
    const result = schema.safeParse({ name: "", payload: { to: ["ok@example.com", "not-an-email"] } });
    expect(result.success).toBe(false);

    const { status, error } = mapped(result.error);

    expect(status).toBe(400);
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.details).toEqual([
      { path: "name", message: "Name is required" },
      { path: "payload.to[1]", message: "Invalid email" },
    ]);
  });

  it("maps a DomainError whose code is in the status map to that status, with its own code, message and details", () => {
    const domainError = new ScheduleMissingError("Schedule 42 was not found", {
      details: [{ path: "id", message: "unknown" }],
    });
    const { status, error } = mapped(domainError, { NOT_FOUND: 404 });

    expect(status).toBe(404);
    expect(error).toEqual({
      code: "NOT_FOUND",
      message: "Schedule 42 was not found",
      details: [{ path: "id", message: "unknown" }],
      correlationId: "corr-map",
    });
  });

  it("maps an unmapped DomainError to 500 INTERNAL_ERROR and warns http.unmapped_domain_error", () => {
    const { status, error, logger } = mapped(new UnmappedRuleError("internal rule detail"));

    expect(status).toBe(500);
    expect(error).toMatchObject({ code: "INTERNAL_ERROR", message: "An unexpected error occurred" });
    expect(JSON.stringify(error)).not.toContain("internal rule detail");
    const [warning] = logger.byEvent("http.unmapped_domain_error");
    expect(warning?.level).toBe("warn");
    expect(warning?.fields).toMatchObject({ code: "SOME_RULE_BROKEN" });
  });

  it("maps another 4xx HttpException to its status with VALIDATION_ERROR", () => {
    const { status, error } = mapped(new BadRequestException("Missing query parameter"));

    expect(status).toBe(400);
    expect(error).toMatchObject({ code: "VALIDATION_ERROR", message: "Missing query parameter" });
  });

  it("maps a 5xx HttpException to its status with INTERNAL_ERROR and a generic message", () => {
    const { status, error, logger } = mapped(new BadGatewayException("upstream secret"));

    expect(status).toBe(502);
    expect(error).toMatchObject({ code: "INTERNAL_ERROR", message: "An unexpected error occurred" });
    expect(JSON.stringify(error)).not.toContain("upstream secret");
    expect(logger.byEvent("http.unhandled_error")).toHaveLength(1);
  });
});

describe("AllExceptionsFilter (other body-parser rejections)", () => {
  it("keeps the 4xx status of other body-parser errors, as VALIDATION_ERROR", () => {
    const unsupported = Object.assign(new Error('unsupported charset "UTF-7"'), {
      type: "charset.unsupported",
      status: 415,
    });
    const { status, error } = mapped(unsupported, {}, "POST", "/nope");

    expect(status).toBe(415);
    expect(error).toMatchObject({ code: "VALIDATION_ERROR", message: "Request body could not be read" });
  });
});

describe("AllExceptionsFilter (body-parser errors wrapped by Nest's Express adapter)", () => {
  it("unwraps the HttpException's cause and never echoes the parser's message", () => {
    const parseError = Object.assign(new SyntaxError("Unexpected token b in JSON: {bad"), {
      type: "entity.parse.failed",
      status: 400,
    });
    const wrapped = new BadRequestException(parseError.message, { cause: parseError });
    const { status, error } = mapped(wrapped, {}, "POST", "/nope");

    expect(status).toBe(400);
    expect(error.message).toBe("Request body is not valid JSON");
    expect(JSON.stringify(error)).not.toContain("{bad");
  });
});

// 004 T079 — multipart errors from the upload endpoint (research R12, contracts/http-files.md).
describe("AllExceptionsFilter (multipart upload errors)", () => {
  const MB = 1024 * 1024;

  /** A MulterError as multer builds it: its message may name the client's field. */
  function multerError(code: string, field?: string): Error {
    return Object.assign(new Error(field === undefined ? code : `${code} - ${field}`), {
      name: "MulterError",
      code,
      field,
    });
  }

  /** What Nest's FilesInterceptor throws: an HttpException keeping the multer error as cause. */
  function wrapped(cause: Error, status = 400): HttpException {
    return new HttpException(`${cause.message}`, status, { cause });
  }

  function mappedUpload(error: unknown, limits?: { maxFiles: number; maxBytes: number }) {
    const logger = new InMemoryLogger();
    const context = new AlsCorrelationContext();
    const filter = new AllExceptionsFilter(logger, context, {}, limits);
    const { res, host } = fakeHttp("POST", "/api/files");
    context.run("corr-upload", () => filter.catch(error, host));
    return { status: res.statusCode, error: ErrorEnvelopeSchema.parse(res.body).error };
  }

  it("LIMIT_FILE_SIZE → 413 PAYLOAD_TOO_LARGE naming the limit", () => {
    const { status, error } = mappedUpload(wrapped(multerError("LIMIT_FILE_SIZE", "files"), 413), {
      maxFiles: 20,
      maxBytes: 10 * MB,
    });

    expect(status).toBe(413);
    expect(error).toMatchObject({
      code: "PAYLOAD_TOO_LARGE",
      message: "Upload too large",
      details: [{ path: "files", message: "each file must be at most 10 MB" }],
    });
  });

  it("LIMIT_FILE_COUNT → 400 VALIDATION_ERROR naming the allowed count", () => {
    const { status, error } = mappedUpload(wrapped(multerError("LIMIT_FILE_COUNT")), {
      maxFiles: 20,
      maxBytes: MB,
    });

    expect(status).toBe(400);
    expect(error).toMatchObject({
      code: "VALIDATION_ERROR",
      message: "Request validation failed",
      details: [{ path: "files", message: "must have 1 to 20 files" }],
    });
  });

  it("LIMIT_UNEXPECTED_FILE → 400 VALIDATION_ERROR with a fixed message that never echoes the field", () => {
    const { status, error } = mappedUpload(wrapped(multerError("LIMIT_UNEXPECTED_FILE", "S3CRET_FIELD")));

    expect(status).toBe(400);
    expect(error).toMatchObject({ code: "VALIDATION_ERROR", message: "Malformed upload" });
    expect(JSON.stringify(error)).not.toContain("S3CRET_FIELD");
  });

  it.each([
    "Multipart: Boundary not found",
    "Unexpected end of form",
    "Malformed part header",
    "Unexpected end of file",
    "Unsupported content type: text/S3CRET",
  ])("a busboy error (%s) → 400 VALIDATION_ERROR Malformed upload", (message) => {
    const { status, error } = mappedUpload(
      new BadRequestException(`Multipart: ${message}`, { cause: new Error(message) }),
    );

    expect(status).toBe(400);
    expect(error).toMatchObject({ code: "VALIDATION_ERROR", message: "Malformed upload" });
    expect(JSON.stringify(error)).not.toContain("S3CRET");
  });

  it("other multer limits → 400 VALIDATION_ERROR Malformed upload", () => {
    for (const code of ["LIMIT_PART_COUNT", "LIMIT_FIELD_KEY", "MISSING_FIELD_NAME"]) {
      const { status, error } = mappedUpload(wrapped(multerError(code, "S3CRET")));
      expect(status).toBe(400);
      expect(error).toMatchObject({ code: "VALIDATION_ERROR", message: "Malformed upload" });
      expect(JSON.stringify(error)).not.toContain("S3CRET");
    }
  });

  it("without known limits, the size and count messages stay fixed", () => {
    expect(mappedUpload(wrapped(multerError("LIMIT_FILE_SIZE"), 413)).error.details).toEqual([
      { path: "files", message: "a file is over the size limit" },
    ]);
    expect(mappedUpload(wrapped(multerError("LIMIT_FILE_COUNT"))).error.details).toEqual([
      { path: "files", message: "too many files" },
    ]);
  });

  it("a plain 4xx HttpException with an unrelated cause keeps the old rule", () => {
    const { status, error } = mappedUpload(
      new BadRequestException("Bad thing", { cause: new Error("other") }),
    );

    expect(status).toBe(400);
    expect(error.message).toBe("Bad thing");
  });
});
