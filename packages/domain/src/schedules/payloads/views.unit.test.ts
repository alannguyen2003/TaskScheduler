// 004 T005 — typed, read-only views of a stored payload (research R2, data-model §1.2).
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../shared/canonical-json.js";
import type { TaskType } from "../task-type.js";
import type { TaskPayload } from "./task-payload.js";
import { emailView, fileImportView, fileReadView, formFillView } from "./views.js";

/** A stored payload as the repository rehydrates it (trusted, not re-validated). */
const stored = (type: TaskType, value: JsonObject): TaskPayload => ({ type, value });

describe("fileReadView", () => {
  it("reads a payload stored with its defaults", () => {
    expect(
      fileReadView(stored("FILE_READ", { path: "a/b.txt", encoding: "latin1", previewChars: 10 })),
    ).toEqual({
      path: "a/b.txt",
      encoding: "latin1",
      previewChars: 10,
    });
  });

  it("applies the defaults when they are missing", () => {
    expect(fileReadView(stored("FILE_READ", { path: "a.txt" }))).toEqual({
      path: "a.txt",
      encoding: "utf8",
      previewChars: 500,
    });
  });

  it("throws TypeError for another type or a malformed value", () => {
    expect(() => fileReadView(stored("EMAIL", { path: "a.txt" }))).toThrow(TypeError);
    expect(() => fileReadView(stored("FILE_READ", { path: 1 }))).toThrow(TypeError);
    expect(() => fileReadView(stored("FILE_READ", { path: "a", encoding: "utf32" }))).toThrow(TypeError);
  });
});

describe("fileImportView", () => {
  it("maps fileRef and path entries, in order, with the stored format and dataset", () => {
    const view = fileImportView(
      stored("FILE_IMPORT", {
        files: [{ fileRef: "upl_0123456789abcdef0123456789abcdef" }, { path: "data/x.csv" }],
        format: "csv",
        dataset: "demo",
      }),
    );

    expect(view).toEqual({
      files: [
        { kind: "upload", fileRef: "upl_0123456789abcdef0123456789abcdef" },
        { kind: "path", path: "data/x.csv" },
      ],
      format: "csv",
      dataset: "demo",
    });
  });

  it("defaults format to auto and leaves dataset absent", () => {
    const view = fileImportView(stored("FILE_IMPORT", { files: [{ path: "x.json" }] }));

    expect(view).toEqual({ files: [{ kind: "path", path: "x.json" }], format: "auto" });
    expect("dataset" in view).toBe(false);
  });

  it("throws TypeError for another type or a malformed entry", () => {
    expect(() => fileImportView(stored("FILE_READ", { files: [] }))).toThrow(TypeError);
    expect(() => fileImportView(stored("FILE_IMPORT", { files: [{ other: "x" }] }))).toThrow(TypeError);
    expect(() => fileImportView(stored("FILE_IMPORT", { files: "x" }))).toThrow(TypeError);
  });
});

describe("formFillView", () => {
  const template = {
    fields: [
      { key: "name", type: "string", required: true },
      { key: "currency", type: "string", required: false, default: "VND" },
      { key: "note", type: "string", required: false, default: null },
    ],
    output: { customer: "{{name}}" },
  };

  it("reads fields, output and data; hasDefault reflects the presence of the default key", () => {
    const view = formFillView(stored("FORM_FILL", { template, data: { name: "A" } }));

    expect(view.template.output).toEqual({ customer: "{{name}}" });
    expect(view.data).toEqual({ name: "A" });
    expect(view.template.fields).toEqual([
      { key: "name", type: "string", required: true, hasDefault: false },
      { key: "currency", type: "string", required: false, hasDefault: true, default: "VND" },
      { key: "note", type: "string", required: false, hasDefault: true, default: null },
    ]);
  });

  it("throws TypeError for another type or a malformed template", () => {
    expect(() => formFillView(stored("EMAIL", { template, data: {} }))).toThrow(TypeError);
    expect(() =>
      formFillView(stored("FORM_FILL", { template: { fields: [{ key: "a" }] }, data: {} })),
    ).toThrow(TypeError);
    expect(() => formFillView(stored("FORM_FILL", { template, data: [] }))).toThrow(TypeError);
  });
});

describe("emailView", () => {
  it("reads a payload stored with its defaults", () => {
    const view = emailView(
      stored("EMAIL", {
        to: ["a@x.test"],
        cc: ["b@x.test"],
        bcc: [],
        subject: "S",
        body: "<p>B</p>",
        isHtml: true,
      }),
    );

    expect(view).toEqual({
      to: ["a@x.test"],
      cc: ["b@x.test"],
      bcc: [],
      subject: "S",
      body: "<p>B</p>",
      isHtml: true,
    });
  });

  it("applies the defaults when they are missing", () => {
    expect(emailView(stored("EMAIL", { to: ["a@x.test"], subject: "S", body: "B" }))).toEqual({
      to: ["a@x.test"],
      cc: [],
      bcc: [],
      subject: "S",
      body: "B",
      isHtml: false,
    });
  });

  it("throws TypeError for another type or a malformed value", () => {
    expect(() => emailView(stored("FORM_FILL", { to: ["a@x.test"], subject: "S", body: "B" }))).toThrow(
      TypeError,
    );
    expect(() => emailView(stored("EMAIL", { to: "a@x.test", subject: "S", body: "B" }))).toThrow(TypeError);
    expect(() => emailView(stored("EMAIL", { to: [1], subject: "S", body: "B" }))).toThrow(TypeError);
  });
});
