import { CORRELATION_ID_PATTERN, LivenessResponseSchema } from "@sta/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api-error";
import { request } from "./http-client";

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
