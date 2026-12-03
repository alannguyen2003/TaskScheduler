import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getReadiness } from "./health.service";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("getReadiness", () => {
  it("maps 200 to ready with the engine and checks", async () => {
    fetchMock.mockResolvedValueOnce(
      json(200, { status: "ready", checks: { database: "ok", engine: { name: "db", status: "ok" } } }),
    );

    await expect(getReadiness()).resolves.toEqual({
      ready: true,
      engine: "db",
      checks: { database: "ok", engine: { name: "db", status: "ok" } },
    });
  });

  it("treats a 503 envelope as a valid 'not ready' answer listing the down checks, not a failure", async () => {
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

    await expect(getReadiness()).resolves.toEqual({ ready: false, down: ["database"] });
  });

  it("rethrows other failures", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(getReadiness()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });
});
