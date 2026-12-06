import { TaskError, TaskPayload, type JsonObject } from "@sta/domain";
import { describe, expect, it } from "vitest";
import {
  FileStoreError,
  type FileLocation,
  type FileStore,
  type FileSummary,
  type SummarizeOptions,
} from "../ports/file-store.js";
import type { ExecutionContext } from "../ports/task-executor.js";
import { FakeClock } from "../testing/fake-clock.js";
import { InMemoryFileStore } from "../testing/in-memory-file-store.js";
import { InMemoryLogger } from "../testing/in-memory-logger.js";
import { FileReadExecutor } from "./file-read-executor.js";

// 004 T028: FILE_READ (US1, FR-011, research R3/R4/R6).

const MARKER = "S3CRET-FILE-CONTENT";
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

function payload(value: JsonObject = { path: "reports/daily.txt" }): TaskPayload {
  return TaskPayload.of("FILE_READ", value, { maxImportFiles: 20 });
}

function setup(store: FileStore) {
  const clock = new FakeClock("2026-12-06T08:00:00.000Z");
  const logger = new InMemoryLogger();
  const ctx: ExecutionContext = {
    signal: new AbortController().signal,
    runId: "0193a3f2-0000-7000-8000-000000000001",
    attempt: 1,
    logger: logger.child({ runId: "0193a3f2-0000-7000-8000-000000000001", attempt: 1 }),
  };
  return { executor: new FileReadExecutor(store, clock), clock, logger, ctx };
}

/** A store whose `summarize` always fails with `error`. */
function failingStore(error: Error): FileStore {
  return {
    summarize: () => Promise.reject(error),
    readBytes: () => Promise.reject(error),
  };
}

async function failureOf(promise: Promise<unknown>): Promise<TaskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(TaskError);
    return error as TaskError;
  }
  throw new Error("expected the execution to fail");
}

describe("FileReadExecutor", () => {
  it("is the FILE_READ executor", () => {
    expect(setup(new InMemoryFileStore()).executor.type).toBe("FILE_READ");
  });

  it("returns the summary with the path as given and the media type from the extension", async () => {
    const store = new InMemoryFileStore({ "files/reports/daily.txt": encode("one\ntwo\nthree") });
    const { executor, ctx } = setup(store);

    const result = await executor.execute(payload(), ctx);

    expect(result).toEqual({
      path: "reports/daily.txt",
      sizeBytes: 13,
      mimeType: "text/plain",
      lineCount: 3,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
      preview: "one\ntwo\nthree",
    });
  });

  it("passes the payload's encoding and previewChars, and reads the read area", async () => {
    const seen: { location?: FileLocation; options?: SummarizeOptions } = {};
    const summary: FileSummary = { sizeBytes: 1, lineCount: 1, sha256: "0".repeat(64), preview: "x" };
    const store: FileStore = {
      summarize: (location, options) => {
        seen.location = location;
        seen.options = options;
        return Promise.resolve(summary);
      },
      readBytes: () => Promise.reject(new Error("not used")),
    };
    const { executor, ctx } = setup(store);

    const result = await executor.execute(
      payload({ path: "data/export.CSV", encoding: "latin1", previewChars: 42 }),
      ctx,
    );

    expect(seen).toEqual({
      location: { area: "files", relativePath: "data/export.CSV" },
      options: { encoding: "latin1", previewChars: 42 },
    });
    expect(result).toMatchObject({ path: "data/export.CSV", mimeType: "text/csv" });
  });

  it.each([
    ["not_found", "FILE_NOT_FOUND", false, "File not found: reports/daily.txt"],
    ["denied", "FILE_ACCESS_DENIED", false, "File access denied: reports/daily.txt"],
    ["io", "EXECUTOR_ERROR", true, "FILE_READ failed unexpectedly (io)"],
  ] as const)("maps %s to %s (retryable: %s)", async (reason, code, retryable, message) => {
    const { executor, ctx } = setup(failingStore(new FileStoreError(reason)));

    const error = await failureOf(executor.execute(payload(), ctx));

    expect({ code: error.code, retryable: error.retryable, message: error.message }).toEqual({
      code,
      retryable,
      message,
    });
  });

  it("reports an unexpected throw as a retryable EXECUTOR_ERROR naming only the error's name", async () => {
    const thrown = new RangeError(`could not decode ${MARKER}`);
    const { executor, ctx, logger } = setup(failingStore(thrown));

    const error = await failureOf(executor.execute(payload(), ctx));

    expect(error.code).toBe("EXECUTOR_ERROR");
    expect(error.retryable).toBe(true);
    expect(error.message).toBe("FILE_READ failed unexpectedly (RangeError)");
    expect(logger.byEvent("task.failed")[0]?.fields).toMatchObject({ errName: "RangeError" });
  });

  it("keeps a system error's code, never its message", async () => {
    const thrown = Object.assign(new Error(`EIO reading ${MARKER}`), { code: "EIO" });
    const { executor, ctx, logger } = setup(failingStore(thrown));

    const error = await failureOf(executor.execute(payload(), ctx));

    expect(error.message).toBe("FILE_READ failed unexpectedly (EIO)");
    expect(logger.byEvent("task.failed")[0]?.fields).toMatchObject({ errName: "Error", errCode: "EIO" });
  });

  it("rethrows the signal's reason when its attempt is aborted", async () => {
    const controller = new AbortController();
    const reason = new Error("timed out");
    const store = new InMemoryFileStore({}, { blockUntilAbort: true });
    const { executor, ctx } = setup(store);

    const work = executor.execute(payload(), { ...ctx, signal: controller.signal });
    controller.abort(reason);

    await expect(work).rejects.toBe(reason);
  });

  it("logs exactly one task.completed record with the logging contract's fields", async () => {
    const inner = new InMemoryFileStore({ "files/reports/daily.txt": encode("one\ntwo\nthree") });
    const { executor, ctx, logger, clock } = setup({
      summarize: async (location, options, signal) => {
        await clock.advance(25);
        return inner.summarize(location, options, signal);
      },
      readBytes: (location, options, signal) => inner.readBytes(location, options, signal),
    });

    await executor.execute(payload(), ctx);

    expect(logger.entries.map((entry) => entry.event)).toEqual(["task.completed"]);
    expect(logger.entries[0]).toMatchObject({
      level: "info",
      fields: {
        runId: ctx.runId,
        attempt: 1,
        type: "FILE_READ",
        durationMs: 25,
        sizeBytes: 13,
        lineCount: 3,
      },
    });
  });

  it("logs exactly one task.failed record with the code and retryability", async () => {
    const { executor, ctx, logger } = setup(failingStore(new FileStoreError("not_found")));

    await failureOf(executor.execute(payload(), ctx));

    expect(logger.entries.map((entry) => entry.event)).toEqual(["task.failed"]);
    expect(logger.entries[0]).toMatchObject({
      level: "warn",
      fields: { type: "FILE_READ", durationMs: 0, errorCode: "FILE_NOT_FOUND", retryable: false },
    });
  });

  it("SC-007: file content never reaches a log record or an error message", async () => {
    const store = new InMemoryFileStore({ "files/reports/daily.txt": encode(`${MARKER}\nmore ${MARKER}`) });
    const { executor, ctx, logger } = setup(store);
    const failing = setup(failingStore(new TypeError(MARKER)));

    const result = await executor.execute(payload(), ctx);
    const error = await failureOf(failing.executor.execute(payload(), failing.ctx));

    // The preview is the result's job (FR-011); logs and errors must not carry it.
    expect(JSON.stringify(result)).toContain(MARKER);
    expect(JSON.stringify([logger.entries, failing.logger.entries])).not.toContain(MARKER);
    expect(error.message).not.toContain(MARKER);
  });
});
