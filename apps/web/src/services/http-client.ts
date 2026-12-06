import { CORRELATION_ID_HEADER, ErrorEnvelopeSchema } from "@sta/contracts";
import { ApiError } from "./api-error";

/** Anything with `parse` — the `@sta/contracts` zod schemas fit. */
export interface Parser<T> {
  parse(input: unknown): T;
}

/** `fetch` options plus `json`, a body serialized with `Content-Type: application/json`. */
export interface RequestOptions extends RequestInit {
  readonly json?: unknown;
}

/** A 2xx answer with what the push simulator and create need besides the body (research R15). */
export interface ResponseWithMeta<T> {
  readonly status: number;
  readonly headers: Headers;
  readonly body: T;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

/**
 * The shared core of `request` and `requestWithMeta`: correlation id, body encoding, and every
 * failure normalized into `ApiError`. A `FormData` body gets no `Content-Type`, so the browser
 * writes the multipart boundary.
 */
async function send(path: string, options: RequestOptions): Promise<{ response: Response; body: unknown }> {
  const { json, ...init } = options;
  const correlationId = crypto.randomUUID();
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  headers.set(CORRELATION_ID_HEADER, correlationId);
  let body = init.body;
  if (json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, ...(body !== undefined ? { body } : {}) });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "The API could not be reached", undefined, correlationId);
  }

  const parsed = await readJson(response);
  if (!response.ok) {
    const envelope = ErrorEnvelopeSchema.safeParse(parsed);
    if (envelope.success) {
      const { code, message, details, correlationId: id } = envelope.data.error;
      throw new ApiError(response.status, code, message, details, id);
    }
    throw new ApiError(
      response.status,
      "UNKNOWN_ERROR",
      `Unexpected response (HTTP ${response.status})`,
      undefined,
      response.headers.get(CORRELATION_ID_HEADER) ?? correlationId,
    );
  }
  return { response, body: parsed };
}

/**
 * The single HTTP client (Constitution IX). Paths are same-origin (the Vite proxy or nginx
 * forwards them to the API). Every call carries a correlation id; failures become `ApiError`.
 */
export async function request<T>(path: string, schema: Parser<T>, options: RequestOptions = {}): Promise<T> {
  const { body } = await send(path, options);
  return schema.parse(body);
}

/** As `request`, but also returns the status and headers of the 2xx answer. */
export async function requestWithMeta<T>(
  path: string,
  schema: Parser<T>,
  options: RequestOptions = {},
): Promise<ResponseWithMeta<T>> {
  const { response, body } = await send(path, options);
  return { status: response.status, headers: response.headers, body: schema.parse(body) };
}
