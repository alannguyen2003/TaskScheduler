import { CORRELATION_ID_PATTERN, LivenessResponseSchema } from "@sta/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api-error";
import { request, requestWithMeta } from "./http-client";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

describe("request", () => {
  it("sends a well-formed X-Correlation-Id and parses the success body with the schema", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { status: "ok" }));

    await expect(request("/health", LivenessResponseSchema)).resolves.toEqual({ status: "ok" });

    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get("X-Correlation-Id")).toMatch(CORRELATION_ID_PATTERN);
  });

  it("turns an error envelope into an ApiError with every field", async () => {
    fetchMock.mockResolvedValueOnce(
      json(503, {
        error: {
          code: "SERVICE_UNAVAILABLE",
          message: "Service is not ready",
          details: [{ path: "checks.database", message: "down" }],
          correlationId: "c-1",
        },
      }),
    );

    const error = await request("/ready", LivenessResponseSchema).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      message: "Service is not ready",
      details: [{ path: "checks.database", message: "down" }],
      correlationId: "c-1",
    });
  });

  it("maps a non-envelope error body to UNKNOWN_ERROR", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>bad gateway</html>", { status: 502 }));

    await expect(request("/ready", LivenessResponseSchema)).rejects.toMatchObject({
      status: 502,
      code: "UNKNOWN_ERROR",
    });
  });

  it("maps a network failure to NETWORK_ERROR with status 0", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(request("/ready", LivenessResponseSchema)).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
    });
  });
});

// 005 T006 — research R15: status and headers for the push simulator and create; FormData bodies.
describe("requestWithMeta", () => {
  it("returns status, headers and the parsed body on 2xx", async () => {
    fetchMock.mockResolvedValueOnce(json(202, { status: "ok" }, { "Idempotent-Replayed": "false" }));

    const answer = await requestWithMeta("/health", LivenessResponseSchema);

    expect(answer.status).toBe(202);
    expect(answer.headers.get("Idempotent-Replayed")).toBe("false");
    expect(answer.body).toEqual({ status: "ok" });
  });

  it("throws the same ApiError as request on an envelope", async () => {
    fetchMock.mockResolvedValueOnce(
      json(409, {
        error: { code: "IDEMPOTENCY_KEY_CONFLICT", message: "Key conflict", correlationId: "c-9" },
      }),
    );

    await expect(requestWithMeta("/api/schedules/push", LivenessResponseSchema)).rejects.toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_KEY_CONFLICT",
      correlationId: "c-9",
    });
  });

  it("throws UNKNOWN_ERROR on a non-envelope body and NETWORK_ERROR on a network failure", async () => {
    fetchMock.mockResolvedValueOnce(new Response("oops", { status: 500 }));
    await expect(requestWithMeta("/x", LivenessResponseSchema)).rejects.toMatchObject({
      status: 500,
      code: "UNKNOWN_ERROR",
    });

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const error = await requestWithMeta("/x", LivenessResponseSchema).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: "NETWORK_ERROR" });
  });
});

describe("request bodies", () => {
  it("sends a FormData body without a Content-Type header, so the browser sets the boundary", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { status: "ok" }));
    const form = new FormData();
    form.append("files", new Blob(["a"]), "a.csv");

    await request("/api/files", LivenessResponseSchema, { method: "POST", body: form });

    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.body).toBe(form);
    expect(new Headers(init?.headers).has("Content-Type")).toBe(false);
  });

  it("serializes a JSON body with Content-Type: application/json", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { status: "ok" }));

    await request("/api/x", LivenessResponseSchema, { method: "POST", json: { a: 1 } });

    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.body).toBe('{"a":1}');
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
  });
});
