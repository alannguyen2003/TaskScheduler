import { Catch, Inject, Injectable, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import { CORRELATION_CONTEXT, LOGGER, type CorrelationContext, type Logger } from "@sta/application";
import { CORRELATION_ID_HEADER, type ErrorCode, type ErrorDetail, type ErrorEnvelope } from "@sta/contracts";
import { DOMAIN_ERROR_STATUS } from "./domain-error-status.js";
import { ServiceUnavailableError } from "./service-unavailable.error.js";

interface HttpResponseLike {
  status(code: number): HttpResponseLike;
  json(body: unknown): unknown;
  getHeader(name: string): unknown;
}
interface HttpRequestLike {
  readonly method: string;
  readonly path: string;
}

interface Mapped {
  readonly status: number;
  readonly code: ErrorCode;
  readonly message: string;
  readonly details?: readonly ErrorDetail[] | undefined;
}

const GENERIC_MESSAGE = "An unexpected error occurred";

/**
 * The single place every API error becomes the error envelope (Constitution VI; FR-028–FR-030).
 * Unexpected errors are logged in full and answered with a generic message; nothing escapes to
 * crash the process.
 */
@Catch()
@Injectable()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(CORRELATION_CONTEXT) private readonly context: CorrelationContext,
    @Inject(DOMAIN_ERROR_STATUS) private readonly domainErrorStatus: Readonly<Record<string, number>>,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<HttpResponseLike>();
    const req = http.getRequest<HttpRequestLike>();

    const mapped = this.map(exception, req);
    const body: ErrorEnvelope = {
      error: {
        code: mapped.code,
        message: mapped.message,
        ...(mapped.details && mapped.details.length > 0 ? { details: [...mapped.details] } : {}),
        correlationId: this.correlationId(res),
      },
    };
    res.status(mapped.status).json(body);
  }

  /** Inside a request the context has the id; the response header is the fallback. */
  private correlationId(res: HttpResponseLike): string {
    const fromHeader = res.getHeader(CORRELATION_ID_HEADER);
    return this.context.currentId() ?? (typeof fromHeader === "string" ? fromHeader : "");
  }

  private map(exception: unknown, req: HttpRequestLike): Mapped {
    if (exception instanceof ServiceUnavailableError) {
      return {
        status: 503,
        code: "SERVICE_UNAVAILABLE",
        message: exception.message,
        details: exception.details,
      };
    }
    this.logger.error("http.unhandled_error", { err: exception, method: req.method, path: req.path });
    return { status: 500, code: "INTERNAL_ERROR", message: GENERIC_MESSAGE };
  }
}
