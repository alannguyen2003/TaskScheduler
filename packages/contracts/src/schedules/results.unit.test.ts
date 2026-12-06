// 004 T037 — task result schemas match contracts/task-results.md.
import { describe, expect, it } from "vitest";
import {
  EmailResultSchema,
  FileImportResultSchema,
  FileReadResultSchema,
  FormFillResultSchema,
  RunErrorCode,
  TaskResultSchemas,
} from "./results.js";
import { TaskType } from "./enums.js";

describe("FileReadResultSchema", () => {
  const example = {
    path: "reports/daily.txt",
    sizeBytes: 1234,
    mimeType: "text/plain",
    lineCount: 3,
    sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    preview: "first characters…",
  };

  it("accepts the contract's example, and an empty file", () => {
    expect(FileReadResultSchema.parse(example)).toEqual(example);
    expect(
      FileReadResultSchema.safeParse({ ...example, sizeBytes: 0, lineCount: 0, preview: "" }).success,
    ).toBe(true);
  });

  it.each([
    ["an upper-case hash", { sha256: example.sha256.toUpperCase() }],
    ["a short hash", { sha256: "abc" }],
    ["a negative size", { sizeBytes: -1 }],
    ["a fractional line count", { lineCount: 1.5 }],
    ["an empty path", { path: "" }],
    ["an unknown field", { encoding: "utf8" }],
  ])("refuses %s", (_name, change) => {
    expect(FileReadResultSchema.safeParse({ ...example, ...change }).success).toBe(false);
  });
});

describe("FormFillResultSchema", () => {
  it("accepts the contract's example, and any JSON output", () => {
    const example = { output: { customer: "Nguyen Van A", invoice: { total: 150000, currency: "VND" } } };

    expect(FormFillResultSchema.parse(example)).toEqual(example);
    for (const output of [null, 1, "text", [true, null]]) {
      expect(FormFillResultSchema.safeParse({ output }).success).toBe(true);
    }
  });

  it("refuses a missing output and an unknown field", () => {
    expect(FormFillResultSchema.safeParse({}).success).toBe(false);
    expect(FormFillResultSchema.safeParse({ output: 1, extra: 2 }).success).toBe(false);
  });
});

describe("RunErrorCode", () => {
  it("lists the FR-005 codes plus the 003 system codes", () => {
    expect(RunErrorCode.options).toHaveLength(11);
    expect(RunErrorCode.options).toContain("RUN_STALLED");
  });
});

describe("EmailResultSchema", () => {
  const example = {
    messageId: "<3f1c9a2e-1b2c-4d5e-8f90-123456789abc@local.test>",
    accepted: ["a@example.test", "b@example.test", "c@example.test"],
    rejected: [],
  };

  it("accepts the contract's example, and a partial refusal", () => {
    expect(EmailResultSchema.parse(example)).toEqual(example);
    expect(
      EmailResultSchema.safeParse({ ...example, accepted: ["a@example.test"], rejected: ["x@refused.test"] })
        .success,
    ).toBe(true);
  });

  it("refuses a messageId without angle brackets or host, a missing list, and an unknown field", () => {
    for (const messageId of ["3f1c@local.test", "<3f1c>", "<a b@local.test>", ""]) {
      expect(EmailResultSchema.safeParse({ ...example, messageId }).success).toBe(false);
    }
    expect(EmailResultSchema.safeParse({ messageId: example.messageId, accepted: [] }).success).toBe(false);
    expect(EmailResultSchema.safeParse({ ...example, extra: 1 }).success).toBe(false);
  });
});

describe("FileImportResultSchema", () => {
  const example = {
    total: 3,
    succeeded: 2,
    failed: 1,
    rowsImported: 5,
    files: [
      { ref: "upl_0f3c5e9a7b2d4c61a8e0f1b2c3d4e5f6", status: "imported", rows: 3 },
      { ref: "data/orders.json", status: "imported", rows: 2 },
      {
        ref: "upl_9ab1c2d3e4f5a6b7c8d9e0f1a2b3c4d5",
        status: "failed",
        error: {
          code: "PARSE_ERROR",
          message: "upl_9ab1c2d3e4f5a6b7c8d9e0f1a2b3c4d5: row 2: wrong number of values",
        },
      },
    ],
  };

  it("accepts the contract's example, and one imported file with 0 rows", () => {
    expect(FileImportResultSchema.parse(example)).toEqual(example);
    expect(
      FileImportResultSchema.safeParse({
        total: 1,
        succeeded: 1,
        failed: 0,
        rowsImported: 0,
        files: [{ ref: "empty.csv", status: "imported", rows: 0 }],
      }).success,
    ).toBe(true);
  });

  it("refuses rows on a failed entry and an error on an imported one", () => {
    const [imported, , failed] = example.files;
    expect(
      FileImportResultSchema.safeParse({
        ...example,
        files: [{ ...imported, error: failed?.error }, example.files[1], failed],
      }).success,
    ).toBe(false);
    expect(
      FileImportResultSchema.safeParse({
        ...example,
        files: [imported, example.files[1], { ...failed, rows: 0 }],
      }).success,
    ).toBe(false);
  });

  it("refuses counts that do not match the entries, and a result with no imported file", () => {
    expect(FileImportResultSchema.safeParse({ ...example, rowsImported: 4 }).success).toBe(false);
    expect(FileImportResultSchema.safeParse({ ...example, succeeded: 1, failed: 2 }).success).toBe(false);
    expect(FileImportResultSchema.safeParse({ ...example, total: 4 }).success).toBe(false);
    expect(
      FileImportResultSchema.safeParse({
        total: 1,
        succeeded: 0,
        failed: 1,
        rowsImported: 0,
        files: [example.files[2]],
      }).success,
    ).toBe(false);
  });

  it("refuses an error code outside the catalogue", () => {
    const files = [
      example.files[0],
      example.files[1],
      { ...example.files[2], error: { code: "TEAPOT", message: "x" } },
    ];
    expect(FileImportResultSchema.safeParse({ ...example, files }).success).toBe(false);
  });
});

describe("TaskResultSchemas", () => {
  it("has exactly one result schema per task type", () => {
    expect(Object.keys(TaskResultSchemas).sort()).toEqual([...TaskType.options].sort());
    expect(TaskResultSchemas.FILE_READ).toBe(FileReadResultSchema);
    expect(TaskResultSchemas.FILE_IMPORT).toBe(FileImportResultSchema);
    expect(TaskResultSchemas.FORM_FILL).toBe(FormFillResultSchema);
    expect(TaskResultSchemas.EMAIL).toBe(EmailResultSchema);
  });
});
