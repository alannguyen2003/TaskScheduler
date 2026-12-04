// 002 T042/T051/T058 — request, idempotency and query schemas.
import { describe, expect, it } from "vitest";
import {
  createScheduleRequestSchemas,
  IdempotencyKeySchema,
  ListRunsQuerySchema,
  ListSchedulesQuerySchema,
  PushEnvelopeSchema,
  ScheduleIdParamSchema,
  SourceNameSchema,
} from "./requests.js";

const schemas = createScheduleRequestSchemas({ maxImportFiles: 20 });
const email = { to: ["a@example.test"], subject: "Hi", body: "x" };

function paths(result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }): string[] {
  return result.success ? [] : (result.error?.issues ?? []).map((issue) => issue.path.join("."));
}

describe("create request", () => {
  it("parses a one-off request and normalizes scheduleAt to UTC", () => {
    const parsed = schemas.createByType.EMAIL.parse({
      type: "EMAIL",
      payload: email,
      scheduleAt: "2026-12-05T08:00:00+07:00",
    });
    expect(parsed.scheduleAt?.toISOString()).toBe("2026-12-05T01:00:00.000Z");
    expect(parsed.payload).toEqual({ ...email, cc: [], bcc: [], isHtml: false });
  });

  it("parses a cron request with timezone and overrides", () => {
    const result = schemas.create.safeParse({
      type: "FILE_READ",
      payload: { path: "a.csv" },
      cronExpr: "0 8 * * 1-5",
      timezone: "Asia/Ho_Chi_Minh",
      maxAttempts: 5,
      timeoutMs: 1000,
    });
    expect(result.success).toBe(true);
  });

  it("requires exactly one timing (FR-001)", () => {
    const both = { type: "EMAIL", payload: email, scheduleAt: "2026-12-05T01:00:00Z", cronExpr: "0 8 * * *" };
    expect(paths(schemas.createByType.EMAIL.safeParse(both))).toEqual([""]);
    expect(paths(schemas.createByType.EMAIL.safeParse({ type: "EMAIL", payload: email }))).toEqual([""]);
  });

  it("refuses a timezone without cron, an unknown timezone, a local time and a wrong field count", () => {
    expect(
      paths(
        schemas.createByType.EMAIL.safeParse({
          type: "EMAIL",
          payload: email,
          scheduleAt: "2026-12-05T01:00:00",
          timezone: "UTC",
        }),
      ),
    ).toEqual(["scheduleAt", "timezone"]);
    expect(
      paths(
        schemas.createByType.EMAIL.safeParse({
          type: "EMAIL",
          payload: email,
          cronExpr: "0 8 * *",
          timezone: "Mars/X",
        }),
      ),
    ).toEqual(["cronExpr", "timezone"]);
  });

  it("reports payload, timing and override violations all at once", () => {
    const result = schemas.createByType.EMAIL.safeParse({
      type: "EMAIL",
      payload: { to: ["nope"], subject: "", body: "x", priority: 1 },
      maxAttempts: 11,
      source: "erp",
    });
    expect(paths(result)).toEqual(["payload.to.0", "payload.subject", "payload", "maxAttempts", "", ""]);
  });

  it("refuses overrides outside their ranges", () => {
    const base = { type: "EMAIL", payload: email, scheduleAt: "2026-12-05T01:00:00Z" };
    expect(paths(schemas.createByType.EMAIL.safeParse({ ...base, maxAttempts: 0, timeoutMs: 999 }))).toEqual([
      "maxAttempts",
      "timeoutMs",
    ]);
  });

  it("uses the configured import limit", () => {
    const tight = createScheduleRequestSchemas({ maxImportFiles: 1 });
    const request = {
      type: "FILE_IMPORT",
      payload: { files: [{ path: "a" }, { path: "b" }] },
      scheduleAt: "2026-12-05T01:00:00Z",
    };
    expect(paths(tight.createByType.FILE_IMPORT.safeParse(request))).toEqual(["payload.files"]);
    expect(schemas.createByType.FILE_IMPORT.safeParse(request).success).toBe(true);
  });
});

describe("push request", () => {
  const push = {
    idempotencyKey: "erp-1",
    source: "erp",
    type: "EMAIL",
    payload: email,
    scheduleAt: "2026-12-05T01:00:00Z",
  };

  it("requires the key and source", () => {
    expect(schemas.pushByType.EMAIL.safeParse(push).success).toBe(true);
    const { idempotencyKey: _k, source: _s, ...bare } = push;
    expect(paths(schemas.pushByType.EMAIL.safeParse(bare))).toEqual(["idempotencyKey", "source"]);
  });

  it("reads the envelope alone, ignoring the rest", () => {
    expect(PushEnvelopeSchema.parse({ ...push, payload: "anything" })).toEqual({
      idempotencyKey: "erp-1",
      source: "erp",
    });
    expect(paths(PushEnvelopeSchema.safeParse({ source: "a b" }))).toEqual(["idempotencyKey", "source"]);
  });
});

describe("key and source formats (FR-016)", () => {
  it("accepts the allowed alphabet and lengths", () => {
    expect(IdempotencyKeySchema.safeParse("a.b:c_d-1").success).toBe(true);
    expect(IdempotencyKeySchema.safeParse("k".repeat(128)).success).toBe(true);
    expect(IdempotencyKeySchema.safeParse("k".repeat(129)).success).toBe(false);
    expect(IdempotencyKeySchema.safeParse("").success).toBe(false);
    expect(SourceNameSchema.safeParse("s".repeat(64)).success).toBe(true);
    expect(SourceNameSchema.safeParse("s".repeat(65)).success).toBe(false);
    expect(SourceNameSchema.safeParse("a/b").success).toBe(false);
  });
});

describe("query schemas", () => {
  it("applies list defaults and coerces numbers", () => {
    expect(ListSchedulesQuerySchema.parse({})).toEqual({ sort: "-createdAt", page: 1, pageSize: 20 });
    expect(
      ListSchedulesQuerySchema.parse({ page: "2", pageSize: "100", status: "paused", type: "EMAIL" }),
    ).toEqual({
      page: 2,
      pageSize: 100,
      status: "paused",
      type: "EMAIL",
      sort: "-createdAt",
    });
  });

  it("refuses unknown parameters and values, and page sizes above 100", () => {
    expect(paths(ListSchedulesQuerySchema.safeParse({ pageSize: "101" }))).toEqual(["pageSize"]);
    expect(paths(ListSchedulesQuerySchema.safeParse({ page: "0" }))).toEqual(["page"]);
    expect(paths(ListSchedulesQuerySchema.safeParse({ status: "sleeping", sort: "name" }))).toEqual([
      "status",
      "sort",
    ]);
    expect(paths(ListSchedulesQuerySchema.safeParse({ limit: "5" }))).toEqual([""]);
    expect(paths(ListRunsQuerySchema.safeParse({ status: "pending" }))).toEqual([""]);
  });

  it("validates the id parameter", () => {
    expect(ScheduleIdParamSchema.safeParse({ id: "0193a3f2-0000-7000-8000-000000000000" }).success).toBe(
      true,
    );
    expect(paths(ScheduleIdParamSchema.safeParse({ id: "abc" }))).toEqual(["id"]);
  });
});
