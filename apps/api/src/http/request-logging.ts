import type { IncomingMessage, ServerResponse } from "node:http";
import { CORRELATION_ID_HEADER } from "@sta/contracts";
import type { PinoLogger } from "@sta/infrastructure";
import type { Request } from "express";
import { pinoHttp } from "pino-http";

const MESSAGE = "request completed";

function correlationIdOf(res: ServerResponse): string | undefined {
  const id = res.getHeader(CORRELATION_ID_HEADER);
  return typeof id === "string" ? id : undefined;
}

/** The `http.request_completed` record (contracts/logging.md). */
function completion(req: IncomingMessage, res: ServerResponse, durationMs: unknown) {
  return {
    event: "http.request_completed",
    // Taken from the response header, not the async context: the response can finish outside it
    // (e.g. a body-parser error raised from a socket callback), and the record must still carry it.
    correlationId: correlationIdOf(res),
    method: req.method,
    path: (req as Request).path,
    statusCode: res.statusCode,
    durationMs,
  };
}

/**
 * Exactly one `http.request_completed` record per request (FR-024), at `error` for 5xx and `info`
 * otherwise. Registered right after the correlation middleware and before the body parser
 * (research R6), so requests rejected by the parser (400/413) are logged too.
 *
 * The record is built once, when the response finishes (`custom*Object`), rather than with
 * `customProps`, which pino-http also evaluates at request start and adds as child bindings:
 * that would duplicate `statusCode`/`durationMs` keys with stale values. Request and response
 * objects are never logged, so headers cannot leak (FR-026; redaction is a second line of defence).
 */
export function createRequestLogging(logger: PinoLogger) {
  return pinoHttp({
    logger: logger.raw,
    autoLogging: true,
    genReqId: (_req, res) => correlationIdOf(res) ?? "",
    // No request/response child bindings on the completion record: quietResLogger logs it with
    // the base logger; quietReqLogger stays off so no `reqId` binding is added either.
    quietReqLogger: false,
    quietResLogger: true,
    serializers: { req: () => ({}), res: () => ({}) },
    customLogLevel: (_req, res, err) => (err !== undefined || res.statusCode >= 500 ? "error" : "info"),
    customSuccessMessage: () => MESSAGE,
    customErrorMessage: () => MESSAGE,
    customSuccessObject: (req, res, val: { responseTime?: unknown }) =>
      completion(req, res, val.responseTime),
    customErrorObject: (req, res, _err, val: { responseTime?: unknown }) =>
      completion(req, res, val.responseTime),
  });
}
