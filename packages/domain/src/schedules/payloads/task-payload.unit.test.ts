// 002 T011 — TaskPayload.of enforces the domain invariant subset (task-payloads.md, D).
// The full 40+ case catalogue runs in apps/api (payload-catalogue.unit.test.ts).
import { describe, expect, it } from "vitest";
import { InvalidPayloadError, UnsupportedTaskTypeError } from "../errors.js";
import { TaskPayload } from "./task-payload.js";

const limits = { maxImportFiles: 3 };

function pathsOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidPayloadError);
    return ((error as InvalidPayloadError).details ?? []).map((detail) => detail.path);
  }
  throw new Error("expected InvalidPayloadError");
}

describe("TaskPayload.of", () => {
  it("refuses an unknown type and a non-object payload", () => {
    expect(() => TaskPayload.of("SMS", {}, limits)).toThrow(UnsupportedTaskTypeError);
    expect(pathsOf(() => TaskPayload.of("EMAIL", ["x"], limits))).toEqual(["payload"]);
  });

  it("returns the payload unchanged when valid", () => {
    const value = { path: "reports/a.csv", encoding: "utf8", previewChars: 500 };
    expect(TaskPayload.of("FILE_READ", value, limits)).toEqual({ type: "FILE_READ", value });
  });

  describe("FILE_READ", () => {
    it("applies the path grammar", () => {
      expect(pathsOf(() => TaskPayload.of("FILE_READ", { path: "../../etc/passwd" }, limits))).toEqual([
        "payload.path",
      ]);
      expect(pathsOf(() => TaskPayload.of("FILE_READ", { path: 42 }, limits))).toEqual(["payload.path"]);
    });
  });

  describe("FILE_IMPORT", () => {
    it("accepts refs and paths within the limit", () => {
      const value = { files: [{ fileRef: `upl_${"a".repeat(32)}` }, { path: "in/a.csv" }] };
      expect(TaskPayload.of("FILE_IMPORT", value, limits).value).toBe(value);
    });

    it("enforces the configured file count", () => {
      expect(pathsOf(() => TaskPayload.of("FILE_IMPORT", { files: [] }, limits))).toEqual(["payload.files"]);
      const four = { files: ["a", "b", "c", "d"].map((p) => ({ path: p })) };
      expect(pathsOf(() => TaskPayload.of("FILE_IMPORT", four, limits))).toEqual(["payload.files"]);
    });

    it("requires exactly one of fileRef/path, valid paths and no duplicates — all reported", () => {
      const value = {
        files: [{ path: "a.csv" }, { path: "a.csv" }, { fileRef: "upl_1", path: "b" }, { path: "/abs" }],
      };
      expect(pathsOf(() => TaskPayload.of("FILE_IMPORT", { ...value }, { maxImportFiles: 10 }))).toEqual([
        "payload.files[1]",
        "payload.files[2]",
        "payload.files[3].path",
      ]);
    });
  });

  describe("FORM_FILL", () => {
    const template = {
      fields: [
        { key: "name", type: "string", required: true },
        { key: "age", type: "number", required: false },
      ],
      output: { greeting: "Hello {{name}}", age: "{{age}}" },
    };

    it("accepts placeholders that name defined fields", () => {
      expect(TaskPayload.of("FORM_FILL", { template, data: { name: "A" } }, limits).type).toBe("FORM_FILL");
    });

    it("refuses bad and duplicate keys, bad types and unknown placeholders together", () => {
      const bad = {
        template: {
          fields: [
            { key: "name", type: "string", required: true },
            { key: "name", type: "text", required: true },
            { key: "9lives", type: "number", required: false },
          ],
          output: "{{name}} {{missing}}",
        },
        data: {},
      };
      expect(pathsOf(() => TaskPayload.of("FORM_FILL", bad, limits))).toEqual([
        "payload.template.fields[1].key",
        "payload.template.fields[1].type",
        "payload.template.fields[2].key",
        "payload.template.output",
      ]);
    });

    it("requires a non-empty field list", () => {
      expect(
        pathsOf(() =>
          TaskPayload.of("FORM_FILL", { template: { fields: [], output: "x" }, data: {} }, limits),
        ),
      ).toEqual(["payload.template.fields"]);
    });
  });

  describe("EMAIL", () => {
    const address = (i: number) => `u${i}@example.test`;

    it("bounds the recipient lists", () => {
      const tooMany = Array.from({ length: 51 }, (_, i) => address(i));
      expect(
        pathsOf(() =>
          TaskPayload.of("EMAIL", { to: [], cc: tooMany, bcc: tooMany, subject: "s", body: "b" }, limits),
        ),
      ).toEqual(["payload.to", "payload.cc", "payload.bcc"]);
    });

    it("accepts 50 recipients and omitted cc/bcc", () => {
      const fifty = Array.from({ length: 50 }, (_, i) => address(i));
      expect(TaskPayload.of("EMAIL", { to: fifty, subject: "s", body: "b" }, limits).type).toBe("EMAIL");
    });
  });
});
