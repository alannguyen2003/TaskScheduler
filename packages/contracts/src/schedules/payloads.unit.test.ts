// 002 T041 — focused per-type payload cases (task-payloads.md). The 40+ case catalogue that runs
// against both contracts and domain lives in apps/api (payload-catalogue.unit.test.ts).
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  createFileImportPayloadSchema,
  EmailPayloadSchema,
  FileReadPayloadSchema,
  FormFillPayloadSchema,
  utf8Length,
} from "./payloads.js";

function issues(schema: z.ZodType, value: unknown): [string, string][] {
  const result = schema.safeParse(value);
  if (result.success) return [];
  return result.error.issues.map((issue) => [issue.path.join("."), issue.message]);
}

const paths = (schema: z.ZodType, value: unknown) => issues(schema, value).map(([path]) => path);

describe("FILE_READ", () => {
  it("applies defaults", () => {
    expect(FileReadPayloadSchema.parse({ path: "reports/a.csv" })).toEqual({
      path: "reports/a.csv",
      encoding: "utf8",
      previewChars: 500,
    });
  });

  it("reports the path problem, the encoding and the preview bound together", () => {
    expect(paths(FileReadPayloadSchema, { path: "../x", encoding: "ebcdic", previewChars: 2001 })).toEqual([
      "path",
      "encoding",
      "previewChars",
    ]);
  });
});

describe("FILE_IMPORT", () => {
  const schema = createFileImportPayloadSchema(2);
  const ref = `upl_${"a".repeat(32)}`;

  it("accepts refs and paths and applies the default format", () => {
    expect(schema.parse({ files: [{ fileRef: ref }, { path: "in/a.csv" }] })).toEqual({
      files: [{ fileRef: ref }, { path: "in/a.csv" }],
      format: "auto",
    });
  });

  it("uses the configured maximum", () => {
    expect(issues(schema, { files: [{ path: "a" }, { path: "b" }, { path: "c" }] })).toEqual([
      ["files", "must have at most 2 entries"],
    ]);
  });

  it("requires exactly one of fileRef/path and refuses duplicates", () => {
    expect(
      paths(createFileImportPayloadSchema(10), {
        files: [{ path: "a" }, { path: "a" }, { fileRef: ref, path: "b" }, {}, { fileRef: "upl_X" }],
      }),
    ).toEqual(["files.2", "files.3", "files.4.fileRef", "files.1"]);
  });
});

describe("FORM_FILL", () => {
  const template = {
    fields: [
      { key: "name", type: "string", required: true },
      { key: "amount", type: "number", required: true, default: 0 },
      { key: "due", type: "date", required: false },
    ],
    output: { customer: "{{name}}", total: "{{amount}}", due: "{{due}}" },
  };

  it("accepts data that satisfies the template", () => {
    expect(
      FormFillPayloadSchema.safeParse({ template, data: { name: "A", due: "2026-12-31" } }).success,
    ).toBe(true);
    expect(
      FormFillPayloadSchema.safeParse({ template, data: { name: "A", due: "2026-12-31T10:00:00+07:00" } })
        .success,
    ).toBe(true);
  });

  it("reports missing required data, wrong types and unknown keys together", () => {
    expect(
      issues(FormFillPayloadSchema, { template, data: { amount: "10", due: "tomorrow", extra: 1 } }),
    ).toEqual([
      ["data.amount", "must be a number"],
      ["data.due", "must be a date"],
      ["data.extra", "is not a field of the template"],
      ["data.name", "is required"],
    ]);
  });

  it("refuses duplicate keys, mistyped defaults and unknown placeholders", () => {
    const bad = {
      fields: [
        { key: "name", type: "string", required: true },
        { key: "name", type: "string", required: false },
        { key: "n", type: "number", required: false, default: "x" },
      ],
      output: "{{name}} {{ghost}}",
    };
    expect(issues(FormFillPayloadSchema, { template: bad, data: { name: "A" } })).toEqual([
      ["template.fields.1.key", "duplicate key"],
      ["template.fields.2.default", "must be a number"],
      ["template.output", "placeholder {{ghost}} names no field"],
    ]);
  });

  it("never accepts null as a value", () => {
    expect(paths(FormFillPayloadSchema, { template, data: { name: null } })).toEqual(["data.name"]);
  });

  it("limits the output depth to 20", () => {
    let deep: unknown = "x";
    for (let i = 0; i < 21; i += 1) deep = [deep];
    expect(
      paths(FormFillPayloadSchema, { template: { ...template, output: deep }, data: { name: "A" } }),
    ).toEqual(["template.output"]);
  });
});

describe("EMAIL", () => {
  const valid = { to: ["a@example.test"], subject: "Hi", body: "x" };

  it("applies defaults", () => {
    expect(EmailPayloadSchema.parse(valid)).toEqual({ ...valid, cc: [], bcc: [], isHtml: false });
  });

  it("reports every violation, including an unknown field (quickstart Q3)", () => {
    expect(issues(EmailPayloadSchema, { to: ["nope"], subject: "", body: "x", priority: 1 })).toEqual([
      ["to.0", "Invalid email address"],
      ["subject", "Too small: expected string to have >=1 characters"],
      ["", 'Unrecognized key: "priority"'],
    ]);
  });

  it("clips a long unknown key in the message", () => {
    const [[, message] = ["", ""]] = issues(EmailPayloadSchema, { ...valid, ["k".repeat(200)]: 1 });
    expect(message.length).toBeLessThan(90);
  });

  it("refuses line breaks in the subject and a body over 100 KB in UTF-8", () => {
    expect(paths(EmailPayloadSchema, { ...valid, subject: "a\r\nBcc: x" })).toEqual(["subject"]);
    expect(paths(EmailPayloadSchema, { ...valid, body: "é".repeat(51_201) })).toEqual(["body"]);
    expect(EmailPayloadSchema.safeParse({ ...valid, body: "a".repeat(102_400) }).success).toBe(true);
  });

  it("bounds recipient lists", () => {
    const many = Array.from({ length: 51 }, (_, i) => `u${i}@example.test`);
    expect(paths(EmailPayloadSchema, { ...valid, to: [], cc: many })).toEqual(["to", "cc"]);
  });
});

describe("utf8Length", () => {
  it("counts UTF-8 bytes", () => {
    expect(utf8Length("abc")).toBe(3);
    expect(utf8Length("é")).toBe(2);
    expect(utf8Length("日")).toBe(3);
    expect(utf8Length("😀")).toBe(4);
  });
});
