// 005 T053 — data-model §3.1–3.2: form values → the exact contracts request body.
import { describe, expect, it } from "vitest";
import { emptyFormValues, switchType, type ScheduleFormValues } from "./form-values";
import { toCreateRequest, toPushRequest } from "./to-request";

const base = (type: ScheduleFormValues["type"]) => switchType(emptyFormValues(), type);

function withValues(type: ScheduleFormValues["type"], patch: Partial<ScheduleFormValues>) {
  const values = base(type);
  return { ...values, ...patch };
}

describe("toCreateRequest", () => {
  it("maps a one-off EMAIL, leaving out empty cc, bcc and advanced values", () => {
    const values = withValues("EMAIL", {
      payload: {
        ...base("EMAIL").payload,
        to: ["a@example.test", "b@example.test"],
        subject: "Hi",
        body: "<b>x</b>",
        isHtml: true,
      },
      timing: { kind: "once", localDateTime: "2027-01-02T03:04", cronExpr: "", timezone: "UTC" },
    });

    expect(toCreateRequest(values)).toEqual({
      type: "EMAIL",
      payload: { to: ["a@example.test", "b@example.test"], subject: "Hi", body: "<b>x</b>", isHtml: true },
      scheduleAt: new Date("2027-01-02T03:04").toISOString(),
    });
  });

  it("sends cc, bcc and advanced values when given", () => {
    const values = withValues("EMAIL", {
      payload: {
        ...base("EMAIL").payload,
        to: ["a@example.test"],
        cc: ["c@example.test"],
        bcc: ["d@example.test"],
      },
      advanced: { maxAttempts: "5", timeoutMs: "20000" },
    });

    const body = toCreateRequest(values);

    expect(body.payload).toMatchObject({ cc: ["c@example.test"], bcc: ["d@example.test"] });
    expect(body).toMatchObject({ maxAttempts: 5, timeoutMs: 20_000 });
  });

  it("sends cronExpr (trimmed) and timezone for recurring timing, and no scheduleAt", () => {
    const values = withValues("FILE_READ", {
      payload: { ...base("FILE_READ").payload, path: "in/a.txt" },
      timing: {
        kind: "cron",
        localDateTime: "2027-01-02T03:04",
        cronExpr: "  0 8 * * 1-5 ",
        timezone: "Asia/Ho_Chi_Minh",
      },
    });

    const body = toCreateRequest(values);

    expect(body).toEqual({
      type: "FILE_READ",
      payload: { path: "in/a.txt", encoding: "utf8", previewChars: 500 },
      cronExpr: "0 8 * * 1-5",
      timezone: "Asia/Ho_Chi_Minh",
    });
    expect(body).not.toHaveProperty("scheduleAt");
  });

  it("maps upload and path files to { fileRef } and { path }, and leaves out an empty dataset", () => {
    const ref = `upl_${"a".repeat(32)}`;
    const values = withValues("FILE_IMPORT", {
      payload: {
        ...base("FILE_IMPORT").payload,
        files: [
          { kind: "upload", fileRef: ref, originalName: "a.csv", sizeBytes: 10 },
          { kind: "path", path: "data/b.json" },
        ],
        format: "csv",
      },
    });

    expect(toCreateRequest(values).payload).toEqual({
      files: [{ fileRef: ref }, { path: "data/b.json" }],
      format: "csv",
    });

    const named = { ...values, payload: { ...values.payload, dataset: " customers " } };
    expect(toCreateRequest(named).payload).toMatchObject({ dataset: "customers" });
  });

  it("keys form-fill data by row key, leaves out empty optional values and parses the output", () => {
    const values = withValues("FORM_FILL", {
      payload: {
        ...base("FORM_FILL").payload,
        fields: [
          { rowId: "row-a", key: "customer", type: "string", required: true, default: "" },
          { rowId: "row-b", key: "amount", type: "number", required: false, default: "10" },
          { rowId: "row-c", key: "note", type: "string", required: false, default: "" },
          { rowId: "row-d", key: "vip", type: "boolean", required: false, default: "" },
        ],
        data: { "row-a": "Ada", "row-b": 42, "row-c": null, "row-d": true },
        outputJson: '{ "who": "{{customer}}", "n": "{{amount}}" }',
      },
    });

    expect(toCreateRequest(values).payload).toEqual({
      template: {
        fields: [
          { key: "customer", type: "string", required: true },
          { key: "amount", type: "number", required: false, default: 10 },
          { key: "note", type: "string", required: false },
          { key: "vip", type: "boolean", required: false },
        ],
        output: { who: "{{customer}}", n: "{{amount}}" },
      },
      data: { customer: "Ada", amount: 42, vip: true },
    });
  });

  it("gives no data for rows whose key is empty or repeated", () => {
    const values = withValues("FORM_FILL", {
      payload: {
        ...base("FORM_FILL").payload,
        fields: [
          { rowId: "row-a", key: "x", type: "string", required: false, default: "" },
          { rowId: "row-b", key: "x", type: "string", required: false, default: "" },
          { rowId: "row-c", key: "", type: "string", required: false, default: "" },
        ],
        data: { "row-a": "first", "row-b": "second", "row-c": "third" },
        outputJson: "{}",
      },
    });

    expect(toCreateRequest(values).payload).toMatchObject({ data: { x: "first" } });
  });
});

describe("toPushRequest", () => {
  it("adds idempotencyKey and source (trimmed) to the create body", () => {
    const values = withValues("EMAIL", {
      payload: { ...base("EMAIL").payload, to: ["a@example.test"], subject: "s", body: "b" },
      idempotencyKey: " sim-1 ",
      source: " dashboard-sim ",
    });

    expect(toPushRequest(values)).toEqual({
      ...toCreateRequest(values),
      idempotencyKey: "sim-1",
      source: "dashboard-sim",
    });
  });
});
