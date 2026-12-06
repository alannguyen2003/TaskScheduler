import { describe, expect, it } from "vitest";
import type { JsonValue } from "../shared/canonical-json.js";
import type { FormField, FormFieldType, FormTemplate } from "../schedules/payloads/views.js";
import { checkFormData, fillTemplate, matchesFieldType, valueOf } from "./form-template.js";

// 004 T041: form fill rules (US2, FR-025–FR-028, research R10, data-model §1.5).

function field(key: string, type: FormFieldType, required: boolean, ...fallback: [JsonValue?]): FormField {
  return fallback.length === 0
    ? { key, type, required, hasDefault: false }
    : { key, type, required, hasDefault: true, default: fallback[0] as JsonValue };
}

const template = (fields: FormField[], output: JsonValue): FormTemplate => ({ fields, output });

const invoice = template(
  [field("name", "string", true), field("amount", "number", true), field("currency", "string", false, "VND")],
  { customer: "{{name}}", invoice: { total: "{{amount}}", currency: "{{currency}}" } },
);

describe("fillTemplate: US2 scenarios", () => {
  it("1: the invoice example, with the default applied and total kept a number", () => {
    const output = fillTemplate(invoice, { name: "Nguyen Van A", amount: 150000 });

    expect(output).toEqual({ customer: "Nguyen Van A", invoice: { total: 150000, currency: "VND" } });
    expect(typeof (output as { invoice: { total: unknown } }).invoice.total).toBe("number");
  });

  it("2: embedded placeholders become text and the rest of the string is kept", () => {
    const form = template([field("name", "string", true), field("amount", "number", true)], {
      greeting: "Dear {{name}}, you owe {{amount}}",
    });

    expect(fillTemplate(form, { name: "A", amount: 150000.5 })).toEqual({
      greeting: "Dear A, you owe 150000.5",
    });
  });

  it("3: an optional value with no default is null when whole and empty text when embedded", () => {
    const form = template([field("name", "string", true), field("note", "string", false)], {
      note: "{{note}}",
      line: "Note: {{note}}.",
    });

    expect(fillTemplate(form, { name: "A" })).toEqual({ note: null, line: "Note: ." });
  });

  it("5: object keys are never filled, only string values", () => {
    const form = template([field("name", "string", true)], { "{{name}}": "{{name}}" });

    expect(fillTemplate(form, { name: "A" })).toEqual({ "{{name}}": "A" });
  });

  it("writes booleans and numbers as text when embedded, and keeps their type when whole", () => {
    const form = template([field("paid", "boolean", true), field("count", "number", true)], {
      paid: "{{paid}}",
      summary: "paid={{paid}} count={{count}}",
    });

    expect(fillTemplate(form, { paid: false, count: 0 })).toEqual({
      paid: false,
      summary: "paid=false count=0",
    });
  });

  it("keeps a date as its string, whole and embedded", () => {
    const form = template([field("due", "date", true)], { due: "{{due}}", text: "due on {{due}}" });

    expect(fillTemplate(form, { due: "2026-12-05T08:00:00+07:00" })).toEqual({
      due: "2026-12-05T08:00:00+07:00",
      text: "due on 2026-12-05T08:00:00+07:00",
    });
  });

  it("fills a placeholder repeated at depth inside arrays and objects", () => {
    const form = template([field("id", "number", true)], {
      ids: ["{{id}}", ["{{id}}", { deep: "#{{id}}-{{id}}" }]],
      meta: { id: "{{id}}" },
    });

    expect(fillTemplate(form, { id: 7 })).toEqual({ ids: [7, [7, { deep: "#7-7" }]], meta: { id: 7 } });
  });

  it("leaves numbers, booleans, null and plain strings unchanged", () => {
    const form = template(
      [field("name", "string", true)],
      [1, true, null, "plain {text}", "{{ name }}", "{name}"],
    );

    expect(fillTemplate(form, { name: "A" })).toEqual([
      1,
      true,
      null,
      "plain {text}",
      "{{ name }}",
      "{name}",
    ]);
  });

  it("fills a whole-string output, and does not change the template", () => {
    const form = template([field("name", "string", true)], "{{name}}");
    const before = JSON.stringify(form);

    expect(fillTemplate(form, { name: "A" })).toBe("A");
    expect(JSON.stringify(form)).toBe(before);
  });

  it("does not reinterpret a value that itself looks like a placeholder", () => {
    const form = template([field("a", "string", true), field("b", "string", true)], "{{a}} {{b}}");

    expect(fillTemplate(form, { a: "{{b}}", b: "x" })).toBe("{{b}} x");
  });
});

describe("matchesFieldType", () => {
  it.each([
    ["string", "text", true],
    ["string", "", true],
    ["string", 1, false],
    ["number", 0, true],
    ["number", -1.5, true],
    ["number", "1", false],
    ["number", Number.POSITIVE_INFINITY, false],
    ["number", Number.NaN, false],
    ["boolean", false, true],
    ["boolean", "true", false],
    ["boolean", 0, false],
    ["string", null, false],
  ] as const)("%s accepts %j: %s", (type, value, expected) => {
    expect(matchesFieldType(type, value)).toBe(expected);
  });

  it.each([
    "2026-12-05",
    "2024-02-29",
    "2026-12-05T08:00:00+07:00",
    "2026-12-05T08:00:00Z",
    "2026-12-05T08:00:00.123Z",
    "2026-12-05T08:00:00.1234567-23:59",
  ])("date accepts %s", (value) => {
    expect(matchesFieldType("date", value)).toBe(true);
  });

  it.each([
    "2026-13-01",
    "2026-02-29",
    "2026-04-31",
    "2026-12-05T08:00:00",
    "2026-12-05T08:00Z",
    "2026-12-05T08:00:00+0700",
    "2026-12-05T24:00:00Z",
    "2026-12-05T08:00:00+24:00",
    "2026-12-05 08:00:00Z",
    "2026-12-05t08:00:00z",
    "20261205",
  ])("date refuses %s", (value) => {
    expect(matchesFieldType("date", value)).toBe(false);
  });

  it("date refuses a non-string", () => {
    expect(matchesFieldType("date", 20261205)).toBe(false);
  });
});

describe("valueOf", () => {
  it("uses a supplied value over the default (FR-027)", () => {
    expect(valueOf(field("currency", "string", false, "VND"), { currency: "USD" })).toEqual({
      present: true,
      value: "USD",
    });
  });

  it("falls back to the default, including a null default", () => {
    expect(valueOf(field("currency", "string", false, "VND"), {})).toEqual({ present: true, value: "VND" });
    expect(valueOf(field("note", "string", false, null), {})).toEqual({ present: true, value: null });
  });

  it("is absent with neither a value nor a default", () => {
    expect(valueOf(field("note", "string", false), {})).toEqual({ present: false });
  });

  it("does not see inherited properties as supplied", () => {
    expect(valueOf(field("toString", "string", false), {})).toEqual({ present: false });
  });
});

describe("checkFormData", () => {
  const form = template(
    [
      field("name", "string", true),
      field("amount", "number", true),
      field("due", "date", false),
      field("currency", "string", false, "VND"),
    ],
    { text: "{{name}} {{amount}} {{due}} {{currency}}" },
  );

  it("finds nothing wrong with good data", () => {
    expect(checkFormData(form, { name: "A", amount: 1, due: "2026-12-05" })).toEqual({
      missing: [],
      invalid: [],
    });
  });

  it("lists required fields with no value and no default as missing, in template order", () => {
    expect(checkFormData(form, {})).toEqual({ missing: ["name", "amount"], invalid: [] });
  });

  it("lists values that do not match their type as invalid", () => {
    expect(checkFormData(form, { name: 1, amount: "ten", due: "2026-13-01" })).toEqual({
      missing: [],
      invalid: ["name", "amount", "due"],
    });
  });

  it("reports missing and invalid together", () => {
    expect(checkFormData(form, { amount: "ten" })).toEqual({ missing: ["name"], invalid: ["amount"] });
  });

  it("checks a default like a supplied value", () => {
    const wrongDefault = template([field("n", "number", false, "zero")], "{{n}}");

    expect(checkFormData(wrongDefault, {})).toEqual({ missing: [], invalid: ["n"] });
  });

  it("treats a null value as invalid, not as absent", () => {
    expect(checkFormData(form, { name: null, amount: 1 })).toEqual({ missing: [], invalid: ["name"] });
  });

  it("counts a placeholder that names no field as missing, after the fields, once", () => {
    const ghost = template([field("name", "string", true)], { a: "{{ghost}}", b: ["{{ghost}} {{other}}"] });

    expect(checkFormData(ghost, {})).toEqual({ missing: ["name", "ghost", "other"], invalid: [] });
  });

  it("ignores data keys the template does not define", () => {
    expect(checkFormData(form, { name: "A", amount: 1, extra: "x" })).toEqual({
      missing: [],
      invalid: [],
    });
  });
});
