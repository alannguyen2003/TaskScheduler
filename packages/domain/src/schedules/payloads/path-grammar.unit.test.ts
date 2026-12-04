// 002 T010 — the sandbox path grammar (contracts/task-payloads.md).
import { describe, expect, it } from "vitest";
import { isValidRelativePath, pathProblem } from "./path-grammar.js";

describe("path grammar", () => {
  it.each([
    "reports/a.csv",
    "a",
    "dir\\file.txt",
    "deep/er/x.json",
    "with space/ok.txt",
    "..hidden/x",
    "a..b",
  ])("accepts %j", (path) => {
    expect(isValidRelativePath(path)).toBe(true);
  });

  it.each([
    ["", "must not be empty"],
    ["/etc/passwd", "must be a relative path"],
    ["\\windows\\system32", "must be a relative path"],
    ["//server/share/x", "must be a relative path"],
    ["\\\\server\\share\\x", "must be a relative path"],
    ["\\\\?\\C:\\x", "must be a relative path"],
    ["C:\\x", "must not start with a drive prefix"],
    ["c:x", "must not start with a drive prefix"],
    ["../../etc/passwd", "must not contain '..' segments"],
    ["a/../b", "must not contain '..' segments"],
    ["a\\..\\b", "must not contain '..' segments"],
    ["a//b", "must not contain empty or '.' segments"],
    ["./a", "must not contain empty or '.' segments"],
    ["a/", "must not contain empty or '.' segments"],
    ["a\u0000b", "must not contain control characters"],
    ["a\nb", "must not contain control characters"],
    ["a\u007fb", "must not contain control characters"],
  ])("refuses %j", (path, problem) => {
    expect(pathProblem(path)).toBe(problem);
  });

  it("enforces the 1024-character limit", () => {
    expect(isValidRelativePath("a".repeat(1024))).toBe(true);
    expect(pathProblem("a".repeat(1025))).toBe("must be at most 1024 characters");
  });
});
