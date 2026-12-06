// 004 T004 — run-level error catalogue and safe message builders (FR-004–FR-006, research R3).
import { describe, expect, it } from "vitest";
import { TaskError } from "./task-error.js";
import { TASK_ERROR_CODES, taskError, TaskErrors } from "./task-error-catalogue.js";

describe("TASK_ERROR_CODES", () => {
  it("holds exactly the FR-005 catalogue plus 003's RUN_STALLED, with their retryable flags", () => {
    expect(TASK_ERROR_CODES).toEqual({
      FILE_NOT_FOUND: false,
      FILE_ACCESS_DENIED: false,
      FILE_TOO_LARGE: false,
      PARSE_ERROR: false,
      TEMPLATE_FIELD_MISSING: false,
      TEMPLATE_FIELD_INVALID: false,
      MAIL_SEND_FAILED: true,
      MAIL_REJECTED: false,
      EXECUTOR_ERROR: true,
      TASK_TIMEOUT: true,
      RUN_STALLED: true,
    });
  });
});

describe("taskError", () => {
  it.each(Object.entries(TASK_ERROR_CODES))(
    "%s takes its retryable flag from the table",
    (code, retryable) => {
      const error = taskError(code as keyof typeof TASK_ERROR_CODES, "message");

      expect(error).toBeInstanceOf(TaskError);
      expect(error.code).toBe(code);
      expect(error.retryable).toBe(retryable);
      expect(error.message).toBe("message");
    },
  );

  it("clips the message to 500 characters", () => {
    expect(taskError("PARSE_ERROR", "x".repeat(600)).message).toHaveLength(500);
  });
});

describe("TaskErrors message builders", () => {
  it("fileNotFound / fileAccessDenied name only the reference", () => {
    expect(TaskErrors.fileNotFound("reports/a.csv")).toMatchObject({
      code: "FILE_NOT_FOUND",
      message: "File not found: reports/a.csv",
      retryable: false,
    });
    expect(TaskErrors.fileAccessDenied("upl_0123456789abcdef0123456789abcdef")).toMatchObject({
      code: "FILE_ACCESS_DENIED",
      message: "File access denied: upl_0123456789abcdef0123456789abcdef",
      retryable: false,
    });
  });

  it("fileTooLarge names the reference and the limit", () => {
    expect(TaskErrors.fileTooLarge("data/big.csv", 10_485_760)).toMatchObject({
      code: "FILE_TOO_LARGE",
      message: "File too large: data/big.csv (limit 10485760 bytes)",
      retryable: false,
    });
  });

  it("parseError names the reference, the row when known, and a fixed reason", () => {
    expect(TaskErrors.parseError("reports/a.csv", 4, "wrong number of values")).toMatchObject({
      code: "PARSE_ERROR",
      message: "reports/a.csv: row 4: wrong number of values",
      retryable: false,
    });
    expect(TaskErrors.parseError("reports/a.json", null, "not valid JSON").message).toBe(
      "reports/a.json: not valid JSON",
    );
  });

  it("templateFields reports missing fields with TEMPLATE_FIELD_MISSING, listing invalid ones too", () => {
    expect(TaskErrors.templateFields(["name", "amount"], [])).toMatchObject({
      code: "TEMPLATE_FIELD_MISSING",
      message: "Missing fields: name, amount",
      retryable: false,
    });
    expect(TaskErrors.templateFields(["name"], ["amount"])).toMatchObject({
      code: "TEMPLATE_FIELD_MISSING",
      message: "Missing fields: name; invalid fields: amount",
    });
  });

  it("templateFields reports only invalid fields with TEMPLATE_FIELD_INVALID", () => {
    expect(TaskErrors.templateFields([], ["amount", "due"])).toMatchObject({
      code: "TEMPLATE_FIELD_INVALID",
      message: "Invalid fields: amount, due",
      retryable: false,
    });
  });

  it("templateFields refuses to build an error with no field", () => {
    expect(() => TaskErrors.templateFields([], [])).toThrow(RangeError);
  });

  it("mail errors carry a fixed reason and the right flag", () => {
    expect(TaskErrors.mailSendFailed("connection refused")).toMatchObject({
      code: "MAIL_SEND_FAILED",
      message: "Mail could not be sent: connection refused",
      retryable: true,
    });
    expect(TaskErrors.mailRejected("all recipients refused (5xx)")).toMatchObject({
      code: "MAIL_REJECTED",
      message: "Mail was rejected: all recipients refused (5xx)",
      retryable: false,
    });
  });

  it("unexpected is a retryable EXECUTOR_ERROR naming the type and the error's name or code", () => {
    expect(TaskErrors.unexpected("EMAIL", "ECONNRESET")).toMatchObject({
      code: "EXECUTOR_ERROR",
      message: "EMAIL failed unexpectedly (ECONNRESET)",
      retryable: true,
    });
  });

  it("clips a message built from a very long reference to 500 characters", () => {
    expect(TaskErrors.fileNotFound(`${"d/".repeat(400)}f.txt`).message.length).toBeLessThanOrEqual(500);
  });
});
