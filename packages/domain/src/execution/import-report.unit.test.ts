import { describe, expect, it } from "vitest";
import { importOutcome, type ImportFileOutcome } from "./import-report.js";
import { TaskErrors } from "./task-error-catalogue.js";
import { TaskError } from "./task-error.js";

// 004 T059: FILE_IMPORT run outcome (FR-022, FR-023, research R9).

const REF = `upl_${"a".repeat(32)}`;

describe("importOutcome", () => {
  it("mixed → success with the exact FR-022 result, in payload order", () => {
    const entries: ImportFileOutcome[] = [
      { ref: REF, status: "imported", rows: 3 },
      { ref: "imports/orders.json", status: "imported", rows: 2 },
      {
        ref: "imports/broken.csv",
        status: "failed",
        error: TaskErrors.parseError("imports/broken.csv", 2, "wrong number of values"),
      },
    ];

    expect(importOutcome(entries)).toEqual({
      kind: "success",
      result: {
        total: 3,
        succeeded: 2,
        failed: 1,
        rowsImported: 5,
        files: [
          { ref: REF, status: "imported", rows: 3 },
          { ref: "imports/orders.json", status: "imported", rows: 2 },
          {
            ref: "imports/broken.csv",
            status: "failed",
            error: { code: "PARSE_ERROR", message: "imports/broken.csv: row 2: wrong number of values" },
          },
        ],
      },
    });
  });

  it("all failed → the first file's code, an All N files failed message, not retryable when none is", () => {
    const outcome = importOutcome([
      { ref: REF, status: "failed", error: TaskErrors.fileNotFound(REF) },
      { ref: "b.csv", status: "failed", error: TaskErrors.parseError("b.csv", null, "file is empty") },
    ]);

    expect(outcome.kind).toBe("failure");
    if (outcome.kind !== "failure") return;
    expect(outcome.error).toBeInstanceOf(TaskError);
    expect({
      code: outcome.error.code,
      message: outcome.error.message,
      retryable: outcome.error.retryable,
    }).toEqual({
      code: "FILE_NOT_FOUND",
      message: `All 2 files failed; first: File not found: ${REF}`,
      retryable: false,
    });
  });

  it("all failed → retryable if any entry is retryable", () => {
    const outcome = importOutcome([
      { ref: "a.csv", status: "failed", error: TaskErrors.parseError("a.csv", 1, "unclosed quote") },
      { ref: "b.csv", status: "failed", error: TaskErrors.unexpected("FILE_IMPORT", "io") },
    ]);

    expect(outcome).toMatchObject({ kind: "failure", error: { code: "PARSE_ERROR", retryable: true } });
  });

  it("the failure message is clipped to 500 characters", () => {
    const long = "x".repeat(600);
    const outcome = importOutcome([{ ref: long, status: "failed", error: TaskErrors.fileNotFound(long) }]);

    expect(outcome.kind === "failure" && outcome.error.message.length).toBe(500);
  });

  it("a single imported file with 0 rows → success", () => {
    expect(importOutcome([{ ref: "empty.csv", status: "imported", rows: 0 }])).toEqual({
      kind: "success",
      result: {
        total: 1,
        succeeded: 1,
        failed: 0,
        rowsImported: 0,
        files: [{ ref: "empty.csv", status: "imported", rows: 0 }],
      },
    });
  });

  it("refuses an empty list (the payload always has at least one file)", () => {
    expect(() => importOutcome([])).toThrow(RangeError);
  });
});
