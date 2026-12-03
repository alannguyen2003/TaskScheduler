import type { IncomingHttpHeaders } from "node:http";
import type { CorrelationContext, IdGenerator } from "@sta/application";
import { CORRELATION_ID_HEADER, CORRELATION_ID_PATTERN } from "@sta/contracts";

// Structural request/response shapes, so the middleware is testable without Express objects.
interface RequestLike {
  readonly headers: IncomingHttpHeaders;
}
interface ResponseLike {
  setHeader(name: string, value: string): unknown;
  getHeader(name: string): unknown;
}
type Next = () => void;

const HEADER_KEY = CORRELATION_ID_HEADER.toLowerCase();

/**
 * Binds every request to a correlation id (FR-021): reuses a well-formed incoming
 * `X-Correlation-Id`, otherwise generates one. The response header is set before anything else
 * runs, so even body-parser failures (400/413) carry it. Registered first (research R6).
 */
export function createCorrelationMiddleware(context: CorrelationContext, ids: IdGenerator) {
  return (req: RequestLike, res: ResponseLike, next: Next): void => {
    const incoming = req.headers[HEADER_KEY];
    const id = typeof incoming === "string" && CORRELATION_ID_PATTERN.test(incoming) ? incoming : ids.next();
    res.setHeader(CORRELATION_ID_HEADER, id);
    context.run(id, next);
  };
}

/**
 * Re-enters the correlation context after the JSON body parser. Body parsing finishes in stream
 * callbacks that run outside the request's AsyncLocalStorage context, so without this the route
 * handler of any request with a body would lose its id (FR-022). Reads the id the first
 * middleware put on the response.
 */
export function createCorrelationRebind(context: CorrelationContext) {
  return (_req: RequestLike, res: ResponseLike, next: Next): void => {
    const id = res.getHeader(CORRELATION_ID_HEADER);
    if (typeof id === "string") context.run(id, next);
    else next();
  };
}
