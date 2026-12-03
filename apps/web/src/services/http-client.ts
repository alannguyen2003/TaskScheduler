import { CORRELATION_ID_HEADER, ErrorEnvelopeSchema } from "@sta/contracts";
import { ApiError } from "./api-error";

/** Anything with `parse` — the `@sta/contracts` zod schemas fit. */
export interface Parser<T> {
  parse(input: unknown): T;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

/**
 * The single HTTP client (Constitution IX). Paths are same-origin (the Vite proxy or nginx
 * forwards them to the API). Every call carries a correlation id; failures become `ApiError`.
 */
export async function request<T>(path: string, schema: Parser<T>, init: RequestInit = {}): Promise<T> {
  const correlationId = crypto.randomUUID();
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  headers.set(CORRELATION_ID_HEADER, correlationId);

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "The API could not be reached", undefined, correlationId);
  }

  const body = await readJson(response);
  if (!response.ok) {
    const envelope = ErrorEnvelopeSchema.safeParse(body);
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
  return schema.parse(body);
}
