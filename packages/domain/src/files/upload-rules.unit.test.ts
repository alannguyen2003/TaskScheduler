import { describe, expect, it } from "vitest";
import { DomainError } from "../errors/domain-error.js";
import { InvalidUploadError, UnsupportedFileTypeError, UploadTooLargeError } from "./errors.js";
import { isFileRef } from "./file-ref.js";
import { ALLOWED_UPLOAD_EXTENSIONS, UploadRules } from "./media-types.js";

// 004 T058: upload intake rules (data-model §1.3, §1.6; research R12).

const MB = 1024 * 1024;
const MAX = 10 * MB;

describe("isFileRef", () => {
  it("accepts upl_ followed by 32 lowercase hex characters", () => {
    expect(isFileRef(`upl_${"0123456789abcdef".repeat(2)}`)).toBe(true);
  });

  it.each([
    `upl_${"A".repeat(32)}`,
    `upl_${"a".repeat(31)}`,
    `upl_${"a".repeat(33)}`,
    `UPL_${"a".repeat(32)}`,
    `upl-${"a".repeat(32)}`,
    `upl_${"g".repeat(32)}`,
    `../upl_${"a".repeat(32)}`,
    "",
  ])("refuses %s", (value) => {
    expect(isFileRef(value)).toBe(false);
  });

  it("refuses anything that is not a string", () => {
    for (const value of [null, undefined, 42, { ref: "upl_" }]) expect(isFileRef(value)).toBe(false);
  });
});

describe("UploadRules.check", () => {
  it("allows .csv, .json and .txt only", () => {
    expect(ALLOWED_UPLOAD_EXTENSIONS).toEqual([".csv", ".json", ".txt"]);
  });

  it.each([
    ["customers.csv", "text/csv"],
    ["CUSTOMERS.CSV", "text/csv"],
    ["orders.json", "application/json"],
    ["Orders.Json", "application/json"],
    ["notes.txt", "text/plain"],
    ["NOTES.TXT", "text/plain"],
  ])("%s is allowed in any case and gets its canonical type %s", (name, canonical) => {
    expect(UploadRules.check(name, "", 10, MAX)).toBe(canonical);
  });

  it.each(["setup.exe", "photo.png", "archive.csv.zip", "noextension", ".csv", "data.CSV.exe"])(
    "%s → UnsupportedFileTypeError on the extension",
    (name) => {
      const error = errorOf(() => UploadRules.check(name, "", 10, MAX, 2));
      expect(error).toBeInstanceOf(UnsupportedFileTypeError);
      expect(error).toMatchObject({
        code: "UNSUPPORTED_FILE_TYPE",
        details: [{ path: "files[2]", message: "extension must be one of .csv, .json, .txt" }],
      });
    },
  );

  it.each([
    ["a.csv", "text/csv"],
    ["a.csv", "application/csv"],
    ["a.csv", "text/x-csv"],
    ["a.csv", "application/vnd.ms-excel"],
    ["a.csv", "text/plain"],
    ["a.json", "application/json"],
    ["a.json", "text/json"],
    ["a.json", "text/plain"],
    ["a.txt", "text/plain"],
  ])("%s declared as %s is accepted", (name, declared) => {
    expect(() => UploadRules.check(name, declared, 10, MAX)).not.toThrow();
  });

  it("accepts an empty or generic declared type, ignores parameters and case", () => {
    for (const declared of [
      "",
      "  ",
      "application/octet-stream",
      "text/csv; charset=utf-8",
      "TEXT/CSV",
      " text/csv ",
    ])
      expect(UploadRules.check("a.csv", declared, 10, MAX)).toBe("text/csv");
    expect(UploadRules.check("a.json", "application/json;charset=UTF-8", 10, MAX)).toBe("application/json");
  });

  it.each([
    ["a.csv", "application/json"],
    ["a.json", "text/csv"],
    ["a.txt", "text/csv"],
    ["a.txt", "application/json"],
    ["a.csv", "image/png"],
    ["a.json", "application/x-msdownload"],
  ])("%s declared as %s → UnsupportedFileTypeError on the declared type", (name, declared) => {
    const error = errorOf(() => UploadRules.check(name, declared, 10, MAX, 1));
    expect(error).toBeInstanceOf(UnsupportedFileTypeError);
    expect((error as DomainError).details).toEqual([
      { path: "files[1]", message: "declared type does not match the extension" },
    ]);
  });

  it("accepts exactly the limit, refuses one byte over with UploadTooLargeError", () => {
    expect(UploadRules.check("a.csv", "text/csv", MAX, MAX)).toBe("text/csv");
    const error = errorOf(() => UploadRules.check("a.csv", "text/csv", MAX + 1, MAX, 3));
    expect(error).toBeInstanceOf(UploadTooLargeError);
    expect(error).toMatchObject({
      code: "PAYLOAD_TOO_LARGE",
      details: [{ path: "files[3]", message: "must be at most 10 MB" }],
    });
  });

  it("an empty file is allowed (the parser reports it)", () => {
    expect(UploadRules.check("a.csv", "text/csv", 0, MAX)).toBe("text/csv");
  });

  it("details and messages never echo the original name", () => {
    const name = "S3CRET-customer-list.exe";
    for (const attempt of [
      () => UploadRules.check(name, "", 1, MAX),
      () => UploadRules.check("S3CRET.csv", "image/png", 1, MAX),
      () => UploadRules.check("S3CRET.csv", "", MAX + 1, MAX),
    ]) {
      const error = errorOf(attempt) as DomainError;
      expect(JSON.stringify({ message: error.message, details: error.details })).not.toContain("S3CRET");
    }
  });
});

describe("InvalidUploadError", () => {
  it("is a VALIDATION_ERROR on files, naming the allowed count", () => {
    const error = new InvalidUploadError(20);
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: [{ path: "files", message: "must have 1 to 20 files" }],
    });
  });
});

function errorOf(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error("expected an error");
}
