// 005 T032 — previewCron.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { envelope, jsonResponse } from "@/test/render";
import { previewCron } from "./cron.service";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const answer = {
  cronExpr: "0 8 * * 1-5",
  timezone: "Asia/Ho_Chi_Minh",
  description: "At 08:00, Monday through Friday",
  occurrences: ["2026-12-07T01:00:00.000Z"],
};

describe("previewCron", () => {
  it("sends cronExpr, timezone and count in the query string", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, answer));

    await expect(previewCron("0 8 * * 1-5", "Asia/Ho_Chi_Minh")).resolves.toEqual(answer);

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]), "http://x");
    expect(url.pathname).toBe("/api/cron-preview");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      cronExpr: "0 8 * * 1-5",
      timezone: "Asia/Ho_Chi_Minh",
      count: "5",
    });
  });

  it("turns a 400 INVALID_CRON_EXPRESSION into ApiError", async () => {
    fetchMock.mockResolvedValueOnce(
      envelope(400, "INVALID_CRON_EXPRESSION", "Invalid cron expression", [
        { path: "cronExpr", message: "no future occurrence" },
      ]),
    );

    await expect(previewCron("0 0 31 2 *", "UTC", 1)).rejects.toMatchObject({
      status: 400,
      code: "INVALID_CRON_EXPRESSION",
      details: [{ path: "cronExpr", message: "no future occurrence" }],
    });
  });
});
