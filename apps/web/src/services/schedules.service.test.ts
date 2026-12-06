import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { envelope, jsonResponse } from "@/test/render";
import { detail, page, runView, SAMPLE_EMAIL_PAYLOAD, summary, uuid } from "@/test/fixtures";
import { CORRELATION_ID_HEADER, IDEMPOTENCY_KEY_HEADER, IDEMPOTENT_REPLAYED_HEADER } from "@sta/contracts";
import { ApiError } from "./api-error";
import {
  cancelSchedule,
  createSchedule,
  getSchedule,
  listRuns,
  listSchedules,
  pauseSchedule,
  pushOnce,
  resumeSchedule,
} from "./schedules.service";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const calledUrl = (n = 0) => String(fetchMock.mock.calls[n]?.[0]);
const calledInit = (n = 0) => fetchMock.mock.calls[n]?.[1];

// 005 T018
describe("listSchedules", () => {
  it("builds the query string from the params, leaving out absent and default values", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(200, page([]))));

    await listSchedules({ sort: "-createdAt", page: 1, pageSize: 20 });
    expect(calledUrl(0)).toBe("/api/schedules");

    await listSchedules({
      status: "paused",
      type: "EMAIL",
      source: "erp",
      sort: "nextRunAt",
      page: 2,
      pageSize: 50,
    });
    const url = new URL(calledUrl(1), "http://x");
    expect(url.pathname).toBe("/api/schedules");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      status: "paused",
      type: "EMAIL",
      source: "erp",
      sort: "nextRunAt",
      page: "2",
      pageSize: "50",
    });
  });

  it("parses the body with ScheduleSummaryPageSchema", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, page([summary()], { total: 45 })));

    const result = await listSchedules({ sort: "-createdAt", page: 1, pageSize: 20 });

    expect(result.total).toBe(45);
    expect(result.items[0]?.type).toBe("EMAIL");
  });

  it("refuses a body that does not match the contract", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: "nope" }));

    await expect(listSchedules({ sort: "-createdAt", page: 1, pageSize: 20 })).rejects.toThrow();
  });

  it("turns a 400 envelope into ApiError", async () => {
    fetchMock.mockResolvedValueOnce(
      envelope(400, "VALIDATION_ERROR", "Invalid query", [{ path: "status", message: "x" }]),
    );

    const error = await listSchedules({ sort: "-createdAt", page: 1, pageSize: 20 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
    expect(calledInit()?.method ?? "GET").toBe("GET");
  });
});

// 005 T032 — detail, runs and the lifecycle actions.
describe("getSchedule and listRuns", () => {
  it("GETs the detail and parses it with ScheduleDetailSchema", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, detail({ id: uuid(3) })));

    const result = await getSchedule(uuid(3));

    expect(calledUrl()).toBe(`/api/schedules/${uuid(3)}`);
    expect(result.payload).toEqual(SAMPLE_EMAIL_PAYLOAD);
  });

  it("GETs a runs page of 20", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, page([runView()], { page: 2 })));

    const result = await listRuns(uuid(3), 2);

    expect(calledUrl()).toBe(`/api/schedules/${uuid(3)}/runs?page=2&pageSize=20`);
    expect(result.items[0]?.attempts).toEqual([]);
  });

  it("turns a 404 into ApiError", async () => {
    fetchMock.mockResolvedValueOnce(envelope(404, "SCHEDULE_NOT_FOUND", "Schedule not found"));

    await expect(getSchedule(uuid(3))).rejects.toMatchObject({ status: 404, code: "SCHEDULE_NOT_FOUND" });
  });
});

describe("lifecycle actions", () => {
  it.each([
    ["pause", pauseSchedule],
    ["resume", resumeSchedule],
    ["cancel", cancelSchedule],
  ] as const)("%s PATCHes its path and parses the summary", async (action, fn) => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, summary({ id: uuid(3), status: "paused" })));

    const result = await fn(uuid(3));

    expect(calledUrl()).toBe(`/api/schedules/${uuid(3)}/${action}`);
    expect(calledInit()?.method).toBe("PATCH");
    expect(result.status).toBe("paused");
  });

  it("turns a 409 into ApiError with its details", async () => {
    fetchMock.mockResolvedValueOnce(
      envelope(409, "INVALID_STATE_TRANSITION", "Cannot pause from status cancelled", [
        { path: "status", message: "cancelled" },
        { path: "action", message: "pause" },
      ]),
    );

    await expect(pauseSchedule(uuid(3))).rejects.toMatchObject({
      status: 409,
      code: "INVALID_STATE_TRANSITION",
      details: [
        { path: "status", message: "cancelled" },
        { path: "action", message: "pause" },
      ],
    });
  });
});

// 005 T056
describe("createSchedule", () => {
  const body = {
    type: "EMAIL" as const,
    payload: { to: ["a@example.test"], subject: "s", body: "b", isHtml: false },
    scheduleAt: "2027-01-01T00:10:00.000Z",
  };

  it("POSTs the JSON body with the Idempotency-Key header; 201 is not a replay", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(201, summary({ id: uuid(7) }), { [IDEMPOTENT_REPLAYED_HEADER]: "false" }),
    );

    const result = await createSchedule(body, "key-1");

    expect(calledUrl()).toBe("/api/schedules");
    const init = calledInit();
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    expect(headers.get(IDEMPOTENCY_KEY_HEADER)).toBe("key-1");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toEqual(body);
    expect(result).toEqual({ schedule: summary({ id: uuid(7) }), replayed: false });
  });

  it("reads 200 with Idempotent-Replayed: true as a replay", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, summary({ id: uuid(8) }), { [IDEMPOTENT_REPLAYED_HEADER]: "true" }),
    );

    const result = await createSchedule(body, "key-1");

    expect(result.replayed).toBe(true);
    expect(result.schedule.id).toBe(uuid(8));
  });

  it("turns a 409 into an ApiError carrying the code", async () => {
    fetchMock.mockResolvedValueOnce(envelope(409, "IDEMPOTENCY_KEY_CONFLICT", "conflict"));

    await expect(createSchedule(body, "key-1")).rejects.toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_KEY_CONFLICT",
    });
  });
});

// 005 T073
describe("pushOnce", () => {
  const body = {
    type: "EMAIL" as const,
    payload: { to: ["demo@example.test"], subject: "s", body: "b", isHtml: false },
    scheduleAt: "2027-01-01T00:10:00.000Z",
    idempotencyKey: "sim-1",
    source: "dashboard-sim",
  };

  it("POSTs the body to /api/schedules/push; 202 is created, with the schedule id and echoed correlation id", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(202, summary({ id: uuid(3) }), {
        [IDEMPOTENT_REPLAYED_HEADER]: "false",
        [CORRELATION_ID_HEADER]: "corr-echo",
      }),
    );

    const answer = await pushOnce(body, 4);

    expect(calledUrl()).toBe("/api/schedules/push");
    expect(calledInit()?.method).toBe("POST");
    expect(JSON.parse(String(calledInit()?.body))).toEqual(body);
    expect(answer).toEqual({
      index: 4,
      httpStatus: 202,
      outcome: "created",
      scheduleId: uuid(3),
      correlationId: "corr-echo",
    });
  });

  it("reads a 200 replay with its schedule id", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, summary({ id: uuid(3) }), { [IDEMPOTENT_REPLAYED_HEADER]: "true" }),
    );

    const answer = await pushOnce(body, 2);

    expect(answer).toMatchObject({ index: 2, httpStatus: 200, outcome: "replayed", scheduleId: uuid(3) });
  });

  it("never throws for an HTTP refusal: the code and the envelope's correlation id are kept", async () => {
    fetchMock.mockResolvedValueOnce(
      envelope(409, "IDEMPOTENCY_KEY_CONFLICT", "conflict", undefined, "corr-409"),
    );

    const answer = await pushOnce(body, 1);

    expect(answer).toEqual({
      index: 1,
      httpStatus: 409,
      outcome: "conflict",
      correlationId: "corr-409",
      errorCode: "IDEMPOTENCY_KEY_CONFLICT",
    });
  });

  it("never throws when the system is unreachable", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const answer = await pushOnce(body, 3);

    expect(answer).toMatchObject({ index: 3, httpStatus: 0, outcome: "error", errorCode: "NETWORK_ERROR" });
    expect(answer).not.toHaveProperty("scheduleId");
  });
});
