import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkDirectories } from "./check-directories.js";

// 004 T012: startup directory checks (specs/004-task-handlers/contracts/configuration.md, research R13).

/** Permission bits do not restrict root, and Windows ignores POSIX modes. */
const cannotRestrictWrites = process.platform === "win32" || process.getuid?.() === 0;

describe("checkDirectories", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "sta-check-dirs-"));
  });

  afterEach(() => {
    chmodSync(root, 0o700);
    rmSync(root, { recursive: true, force: true });
  });

  it("passes an existing directory, writable or not requested", () => {
    const dir = join(root, "files");
    mkdirSync(dir);

    expect(checkDirectories([{ variable: "FILES_BASE_DIR", path: dir }])).toEqual([]);
    expect(checkDirectories([{ variable: "UPLOADS_DIR", path: dir, writable: true }])).toEqual([]);
  });

  it("reports a missing directory", () => {
    expect(checkDirectories([{ variable: "FILES_BASE_DIR", path: join(root, "missing") }])).toEqual([
      { variable: "FILES_BASE_DIR", reason: "directory does not exist" },
    ]);
  });

  it("reports a file in place of a directory as a missing directory", () => {
    const file = join(root, "not-a-dir");
    writeFileSync(file, "x");

    expect(checkDirectories([{ variable: "UPLOADS_DIR", path: file, writable: true }])).toEqual([
      { variable: "UPLOADS_DIR", reason: "directory does not exist" },
    ]);
  });

  it.skipIf(cannotRestrictWrites)("reports a read-only directory when it must be writable", () => {
    const dir = join(root, "read-only");
    mkdirSync(dir);
    chmodSync(dir, 0o555);

    try {
      expect(checkDirectories([{ variable: "UPLOADS_DIR", path: dir, writable: true }])).toEqual([
        { variable: "UPLOADS_DIR", reason: "directory is not writable" },
      ]);
      // Without `writable`, a read-only directory is fine (the worker only reads).
      expect(checkDirectories([{ variable: "UPLOADS_DIR", path: dir }])).toEqual([]);
    } finally {
      chmodSync(dir, 0o700);
    }
  });

  it("lists every failing variable, in order, and never echoes the path", () => {
    const issues = checkDirectories([
      { variable: "FILES_BASE_DIR", path: join(root, "secret-missing-a") },
      { variable: "UPLOADS_DIR", path: join(root, "secret-missing-b"), writable: true },
    ]);

    expect(issues).toEqual([
      { variable: "FILES_BASE_DIR", reason: "directory does not exist" },
      { variable: "UPLOADS_DIR", reason: "directory does not exist" },
    ]);
    expect(JSON.stringify(issues)).not.toContain("secret-missing");
  });
});
