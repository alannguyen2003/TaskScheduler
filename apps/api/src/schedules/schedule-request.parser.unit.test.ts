// 002 T045/T053 — the request parser: body shape, type pre-check, per-type schema, push envelope.
import { createScheduleRequestSchemas } from "@sta/contracts";
import { UnsupportedTaskTypeError } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { ScheduleRequestParser } from "./schedule-request.parser.js";

const parser = new ScheduleRequestParser(createScheduleRequestSchemas({ maxImportFiles: 20 }));
const email = { to: ["a@example.test"], subject: "Hi", body: "x" };

function zodPaths(fn: () => unknown): string[] {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ZodError);
    return (error as ZodError).issues.map((issue) => issue.path.join("."));
  }
  throw new Error("expected a ZodError");
}

describe("ScheduleRequestParser.body", () => {
  it("accepts a JSON object and refuses anything else", () => {
    expect(parser.body({ a: 1 })).toEqual({ a: 1 });
    for (const bad of [undefined, null, [], "x", 3]) expect(zodPaths(() => parser.body(bad))).toEqual([""]);
  });
});

describe("ScheduleRequestParser.createDraft", () => {
  it("maps a one-off request to a draft with a UTC Date and defaults applied", () => {
    const draft = parser.createDraft({
      type: "EMAIL",
      payload: email,
      scheduleAt: "2026-12-05T08:00:00+07:00",
    });

    expect(draft).toEqual({
      type: "EMAIL",
      payload: { ...email, cc: [], bcc: [], isHtml: false },
      timing: { scheduleAt: new Date("2026-12-05T01:00:00.000Z") },
      maxAttempts: undefined,
      timeoutMs: undefined,
    });
  });

  it("maps a cron request with its timezone and overrides", () => {
    expect(
      parser.createDraft({
        type: "FILE_READ",
        payload: { path: "a.csv" },
        cronExpr: "0 8 * * 1-5",
        maxAttempts: 2,
      }),
    ).toMatchObject({ timing: { cronExpr: "0 8 * * 1-5", timezone: undefined }, maxAttempts: 2 });
  });

  it("reports a missing or non-string type as VALIDATION_ERROR on path type", () => {
    expect(zodPaths(() => parser.createDraft({ payload: email }))).toEqual(["type"]);
    expect(zodPaths(() => parser.createDraft({ type: 7, payload: email }))).toEqual(["type"]);
  });

  it("reports an unknown type as UNSUPPORTED_TASK_TYPE before anything else", () => {
    expect(() => parser.createDraft({ type: "SMS", payload: "garbage" })).toThrow(UnsupportedTaskTypeError);
  });

  it("refuses push-only fields on create", () => {
    expect(
      zodPaths(() =>
        parser.createDraft({
          type: "EMAIL",
          payload: email,
          scheduleAt: "2026-12-05T01:00:00Z",
          source: "erp",
        }),
      ),
    ).toEqual([""]);
  });
});

describe("ScheduleRequestParser.idempotencyKeyHeader", () => {
  it("passes a valid key through and refuses a malformed one", () => {
    expect(parser.idempotencyKeyHeader(undefined)).toBeUndefined();
    expect(parser.idempotencyKeyHeader("k-1")).toBe("k-1");
    expect(zodPaths(() => parser.idempotencyKeyHeader("has space"))).toEqual(["Idempotency-Key"]);
  });
});

describe("ScheduleRequestParser push", () => {
  const push = {
    idempotencyKey: "erp-1",
    source: "erp",
    type: "EMAIL",
    payload: email,
    scheduleAt: "2026-12-05T01:00:00Z",
  };

  it("reads key and source first and fingerprints the body without the key", () => {
    expect(parser.pushEnvelope(push)).toEqual({
      idempotencyKey: "erp-1",
      source: "erp",
      rawRequest: { source: "erp", type: "EMAIL", payload: email, scheduleAt: "2026-12-05T01:00:00Z" },
    });
  });

  it("refuses a push without key or source", () => {
    expect(zodPaths(() => parser.pushEnvelope({ type: "EMAIL" }))).toEqual(["idempotencyKey", "source"]);
  });

  it("parses the whole push body into a draft", () => {
    expect(parser.pushDraft(push).type).toBe("EMAIL");
  });
});
