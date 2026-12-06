import { describe, expect, it } from "vitest";
import { ALLOWED_UPLOAD_EXTENSIONS, UPLOAD_FIELD, UploadFilesResponseSchema } from "./files.js";

// 004 T077: the POST /api/files response (contracts/http-files.md).

const example = {
  files: [
    {
      fileRef: "upl_0f3c5e9a7b2d4c61a8e0f1b2c3d4e5f6",
      originalName: "customers.csv",
      sizeBytes: 2048,
      mimeType: "text/csv",
    },
  ],
};

describe("UploadFilesResponseSchema", () => {
  it("accepts the contract's example, and several files of each type", () => {
    expect(UploadFilesResponseSchema.parse(example)).toEqual(example);
    expect(
      UploadFilesResponseSchema.safeParse({
        files: [
          example.files[0],
          {
            ...example.files[0],
            fileRef: `upl_${"a".repeat(32)}`,
            originalName: "khách-hàng.json",
            mimeType: "application/json",
          },
          {
            ...example.files[0],
            fileRef: `upl_${"b".repeat(32)}`,
            originalName: "notes.txt",
            mimeType: "text/plain",
            sizeBytes: 0,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it.each([
    ["a reference that is not a FileRef", { fileRef: "customers.csv" }],
    ["an uppercase reference", { fileRef: `upl_${"A".repeat(32)}` }],
    ["an empty name", { originalName: "" }],
    ["a name over 255 characters", { originalName: "x".repeat(256) }],
    ["a negative size", { sizeBytes: -1 }],
    ["a type that is not canonical", { mimeType: "application/vnd.ms-excel" }],
    ["an unknown field", { declaredType: "text/csv" }],
  ])("refuses %s", (_name, change) => {
    expect(UploadFilesResponseSchema.safeParse({ files: [{ ...example.files[0], ...change }] }).success).toBe(
      false,
    );
  });

  it("refuses an empty list", () => {
    expect(UploadFilesResponseSchema.safeParse({ files: [] }).success).toBe(false);
  });
});

describe("upload constants", () => {
  it("the field is files; the extensions are .csv, .json and .txt", () => {
    expect(UPLOAD_FIELD).toBe("files");
    expect(ALLOWED_UPLOAD_EXTENSIONS).toEqual([".csv", ".json", ".txt"]);
  });
});
