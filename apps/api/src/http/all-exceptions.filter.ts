import {
  Catch,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import { CORRELATION_CONTEXT, LOGGER, type CorrelationContext, type Logger } from "@sta/application";
import { CORRELATION_ID_HEADER, type ErrorCode, type ErrorDetail, type ErrorEnvelope } from "@sta/contracts";
import { isDomainError } from "@sta/domain";
import { ZodError } from "zod";
import { DOMAIN_ERROR_STATUS } from "./domain-error-status.js";
import { ServiceUnavailableError } from "./service-unavailable.error.js";
import { UPLOAD_LIMITS, type UploadLimits } from "./upload-limits.js";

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
    @Optional() @Inject(UPLOAD_LIMITS) private readonly uploadLimits?: UploadLimits,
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

  /** Research R7, in its stated order. The first matching rule wins. */
  private map(exception: unknown, req: HttpRequestLike): Mapped {
    // 1. Business-rule errors: the status comes from the injectable map, so later features add
    //    codes without touching this filter (FR-029).
    if (isDomainError(exception)) {
      const status = this.domainErrorStatus[exception.code];
      if (status === undefined) {
        this.logger.warn("http.unmapped_domain_error", { code: exception.code, err: exception });
        return internalError();
      }
      return {
        status,
        // The status map is the registry of codes exposed over HTTP; each feature that maps a
        // code also adds it to the contracts ErrorCode union, so this cast is checked by tests
        // parsing every body with ErrorEnvelopeSchema.
        code: exception.code as ErrorCode,
        message: exception.message,
        details: exception.details,
      };
    }

    // 2. Request validation (ZodValidationPipe).
    if (exception instanceof ZodError) {
      return {
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: exception.issues.map((issue) => ({ path: formatPath(issue.path), message: issue.message })),
      };
    }

    // 3. Body-parser errors, raised before routing. Nest's Express adapter wraps them in an
    //    HttpException (keeping the original as `cause`), so look through it: the wrapper's message
    //    is the parser's own and may quote the body.
    const bodySource = bodyParserError(exception);
    const bodyError = bodySource?.type;
    if (bodyError === "entity.parse.failed") {
      return { status: 400, code: "VALIDATION_ERROR", message: "Request body is not valid JSON" };
    }
    if (bodyError === "entity.too.large") {
      return { status: 413, code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" };
    }
    // Other body-parser rejections (unsupported charset or encoding, aborted request, …) are
    // client errors too: keep their 4xx status.
    const bodyStatus = bodySource === undefined ? undefined : clientErrorStatus(bodySource);
    if (bodyStatus !== undefined) {
      return { status: bodyStatus, code: "VALIDATION_ERROR", message: "Request body could not be read" };
    }

    // 3b. Multipart errors from the upload endpoint (004 research R12). Nest wraps multer's and
    //     busboy's errors in an HttpException; their messages can name the client's field, so
    //     each gets a fixed message.
    const multipart = multipartErrorCode(exception);
    if (multipart !== undefined) return this.multipartError(multipart);

    // 4. Unmatched route, including an unsupported method on an existing path.
    if (exception instanceof NotFoundException) {
      return { status: 404, code: "NOT_FOUND", message: `Route ${req.method} ${req.path} not found` };
    }

    // 5. Readiness failure.
    if (exception instanceof ServiceUnavailableError) {
      return {
        status: 503,
        code: "SERVICE_UNAVAILABLE",
        message: exception.message,
        details: exception.details,
      };
    }

    // 6. Any other HttpException: its status; a client error keeps its message, a server error
    //    is logged and answered generically.
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status < 500) return { status, code: "VALIDATION_ERROR", message: exception.message };
      this.logUnhandled(exception, req);
      return { ...internalError(), status };
    }

    // 7. Anything else: never leak it (FR-030).
    this.logUnhandled(exception, req);
    return internalError();
  }

  private multipartError(code: string): Mapped {
    const limits = this.uploadLimits;
    switch (code) {
      case "LIMIT_FILE_SIZE": {
        const message =
          limits === undefined
            ? "a file is over the size limit"
            : `each file must be at most ${Math.round((limits.maxBytes / MB) * 100) / 100} MB`;
        return {
          status: 413,
          code: "PAYLOAD_TOO_LARGE",
          message: "Upload too large",
          details: [{ path: "files", message }],
        };
      }
      case "LIMIT_FILE_COUNT": {
        const message = limits === undefined ? "too many files" : `must have 1 to ${limits.maxFiles} files`;
        return {
          status: 400,
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          details: [{ path: "files", message }],
        };
      }
      case "LIMIT_UNEXPECTED_FILE":
        return {
          status: 400,
          code: "VALIDATION_ERROR",
          message: "Malformed upload",
          details: [{ path: "files", message: 'files must be sent in the "files" field' }],
        };
      default:
        return { status: 400, code: "VALIDATION_ERROR", message: "Malformed upload" };
    }
  }

  private logUnhandled(exception: unknown, req: HttpRequestLike): void {
    this.logger.error("http.unhandled_error", { err: exception, method: req.method, path: req.path });
  }
}

const MB = 1024 * 1024;

/** busboy's error messages (Nest's `busboyExceptions`), which carry no code. */
const BUSBOY_MESSAGES = [
  "Multipart: Boundary not found",
  "Malformed part header",
  "Unexpected end of form",
  "Unexpected end of file",
  "Unsupported content type",
];

/**
 * The multer code of an upload error Nest wrapped in an HttpException, `"BUSBOY"` for a busboy
 * parse error, or undefined for anything else.
 */
function multipartErrorCode(exception: unknown): string | undefined {
  if (!(exception instanceof HttpException) || !(exception.cause instanceof Error)) return undefined;
  const cause = exception.cause as Error & { code?: unknown };
  if (cause.name === "MulterError" && typeof cause.code === "string") return cause.code;
  if (BUSBOY_MESSAGES.some((message) => cause.message.startsWith(message))) return "BUSBOY";
  return undefined;
}

function internalError(): Mapped {
  return { status: 500, code: "INTERNAL_ERROR", message: GENERIC_MESSAGE };
}

/** `["payload", "to", 1, "email"]` → `payload.to[1].email`; the root is `""`. */
function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((joined, key) => {
    if (typeof key === "number") return `${joined}[${key}]`;
    const name = String(key);
    return joined === "" ? name : `${joined}.${name}`;
  }, "");
}

interface BodyParserError {
  readonly type: string;
  readonly status?: unknown;
}

function isBodyParserError(value: unknown): value is BodyParserError {
  return (
    typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string"
  );
}

/**
 * body-parser marks its errors with a `type` (e.g. `entity.parse.failed`). Returns that error,
 * whether it arrives raw or as the `cause` of Nest's HttpException wrapper.
 */
function bodyParserError(exception: unknown): BodyParserError | undefined {
  if (isBodyParserError(exception)) return exception;
  const cause = exception instanceof Error ? exception.cause : undefined;
  return isBodyParserError(cause) ? cause : undefined;
}

/** The error's own `status` when it is a 4xx, else undefined. */
function clientErrorStatus(exception: unknown): number | undefined {
  const { status } = exception as { status?: unknown };
  return typeof status === "number" && status >= 400 && status < 500 ? status : undefined;
}
