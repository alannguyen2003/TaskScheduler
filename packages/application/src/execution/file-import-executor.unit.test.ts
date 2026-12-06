import { TaskError, TaskPayload, type JsonObject } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { FileStoreError, type FileStore } from "../ports/file-store.js";
import { ImportParseError } from "../ports/import-parser.js";
import type { ExecutionContext } from "../ports/task-executor.js";
import { FakeClock } from "../testing/fake-clock.js";
import { InMemoryFileStore } from "../testing/in-memory-file-store.js";
import { InMemoryImportedRecords } from "../testing/in-memory-imported-records.js";
import { InMemoryLogger } from "../testing/in-memory-logger.js";
import { InMemoryUploadedFiles } from "../testing/in-memory-uploaded-files.js";
import { ScriptedImportParser } from "../testing/scripted-import-parser.js";
import { FileImportExecutor } from "./file-import-executor.js";

// 004 T075: FILE_IMPORT (US4, FR-018–FR-024, research R8, R9).

const MARKER = "S3CRET-ROW";
const RUN_ID = "0193a3f2-0000-7000-8000-000000000004";
const MAX = 1024;
const ref = (n: number) => `upl_${n.toString(16).padStart(32, "0")}`;
const encode = (text: string) => new TextEncoder().encode(text);

const CUSTOMERS = `name,amount\n${MARKER},1\nBinh,2\nChi,3\n`;
const ORDERS = '[{"id":1},{"id":2}]';
const BROKEN = "a,b\n1,2\n3,4,5\n";
const customerRows: JsonObject[] = [
  { name: MARKER, amount: "1" },
  { name: "Binh", amount: "2" },
  { name: "Chi", amount: "3" },
];

function setup() {
  const files = new InMemoryFileStore();
  const uploads = new InMemoryUploadedFiles();
  const parser = new ScriptedImportParser()
    .on(CUSTOMERS, customerRows)
    .on(ORDERS, [{ id: 1 }, { id: 2 }])
    .on(BROKEN, new ImportParseError(2, "wrong number of values"));
  const records = new InMemoryImportedRecords();
  const logger = new InMemoryLogger();
  const executor = new FileImportExecutor(
    { files, uploads, parser, records, clock: new FakeClock() },
    { maxFileBytes: MAX },
  );
  const ctx: ExecutionContext = { signal: new AbortController().signal, runId: RUN_ID, attempt: 2, logger };
  const upload = async (n: number, originalName: string, content: string) => {
    files.put("uploads", ref(n), encode(content));
    await uploads.insertMany([
      {
        fileRef: ref(n),
        originalName,
        sizeBytes: encode(content).byteLength,
        mimeType: "text/plain",
        sha256: "0".repeat(64),
        uploadedAt: new Date("2026-12-06T00:00:00Z"),
      },
    ]);
  };
  return { files, uploads, parser, records, logger, executor, ctx, upload };
}

function payload(entries: JsonObject[], extra: JsonObject = {}): TaskPayload {
  return TaskPayload.of("FILE_IMPORT", { files: entries, ...extra }, { maxImportFiles: 20 });
}

async function failureOf(promise: Promise<unknown>): Promise<TaskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(TaskError);
    return error as TaskError;
  }
  throw new Error("expected the import to fail");
}

describe("FileImportExecutor", () => {
  it("is the FILE_IMPORT executor", () => {
    expect(setup().executor.type).toBe("FILE_IMPORT");
  });

  it("US4 scenario 5: CSV, JSON and a broken CSV → the exact result; rows stored with source, row number, dataset", async () => {
    const s = setup();
    await s.upload(1, "customers.csv", CUSTOMERS);
    s.files.put("files", "imports/orders.json", encode(ORDERS));
    await s.upload(3, "broken.csv", BROKEN);

    const result = await s.executor.execute(
      payload([{ fileRef: ref(1) }, { path: "imports/orders.json" }, { fileRef: ref(3) }], {
        dataset: "crm",
      }),
      s.ctx,
    );

    expect(result).toEqual({
      total: 3,
      succeeded: 2,
      failed: 1,
      rowsImported: 5,
      files: [
        { ref: ref(1), status: "imported", rows: 3 },
        { ref: "imports/orders.json", status: "imported", rows: 2 },
        {
          ref: ref(3),
          status: "failed",
          error: { code: "PARSE_ERROR", message: `${ref(3)}: row 2: wrong number of values` },
        },
      ],
    });
    expect(s.records.calls).toHaveLength(1);
    expect(s.records.calls[0]).toMatchObject({ runId: RUN_ID, attempt: 2 });
    expect(await s.records.findByRun(RUN_ID)).toEqual([
      { sourceFile: ref(1), rowNumber: 1, dataset: "crm", data: customerRows[0], attempt: 2 },
      { sourceFile: ref(1), rowNumber: 2, dataset: "crm", data: customerRows[1], attempt: 2 },
      { sourceFile: ref(1), rowNumber: 3, dataset: "crm", data: customerRows[2], attempt: 2 },
      { sourceFile: "imports/orders.json", rowNumber: 1, dataset: "crm", data: { id: 1 }, attempt: 2 },
      { sourceFile: "imports/orders.json", rowNumber: 2, dataset: "crm", data: { id: 2 }, attempt: 2 },
    ]);
  });

  it("without a dataset, rows are stored with dataset null", async () => {
    const s = setup();
    s.files.put("files", "orders.json", encode(ORDERS));

    await s.executor.execute(payload([{ path: "orders.json" }]), s.ctx);

    expect((await s.records.findByRun(RUN_ID)).map((row) => row.dataset)).toEqual([null, null]);
  });

  it("an unknown fileRef → FILE_NOT_FOUND for that file only", async () => {
    const s = setup();
    s.files.put("files", "orders.json", encode(ORDERS));

    const result = await s.executor.execute(payload([{ fileRef: ref(9) }, { path: "orders.json" }]), s.ctx);

    expect(result).toMatchObject({
      succeeded: 1,
      files: [
        {
          ref: ref(9),
          status: "failed",
          error: { code: "FILE_NOT_FOUND", message: `File not found: ${ref(9)}` },
        },
        { ref: "orders.json", status: "imported", rows: 2 },
      ],
    });
  });

  it("a path file over the limit → FILE_TOO_LARGE; a missing or denied path → its code", async () => {
    const s = setup();
    s.files.put("files", "big.csv", new Uint8Array(MAX + 1));
    s.files.put("files", "orders.json", encode(ORDERS));

    const result = await s.executor.execute(
      payload([{ path: "big.csv" }, { path: "missing.csv" }, { path: "orders.json" }]),
      s.ctx,
    );

    expect(result).toMatchObject({
      files: [
        { ref: "big.csv", status: "failed", error: { code: "FILE_TOO_LARGE" } },
        { ref: "missing.csv", status: "failed", error: { code: "FILE_NOT_FOUND" } },
        { ref: "orders.json", status: "imported" },
      ],
    });
  });

  it("format: auto uses the upload's original name, and format csv/json overrides it", async () => {
    const s = setup();
    await s.upload(1, "orders.JSON", ORDERS);
    await s.upload(2, "export.txt", CUSTOMERS);

    await s.executor.execute(payload([{ fileRef: ref(1) }, { fileRef: ref(2) }]), s.ctx);
    await s.executor.execute(payload([{ fileRef: ref(1) }], { format: "csv" }), s.ctx);

    expect(s.parser.calls.map((call) => call.format)).toEqual(["json", "csv", "csv"]);
  });

  it("all failed → the run-level error per importOutcome, nothing stored", async () => {
    const s = setup();
    await s.upload(3, "broken.csv", BROKEN);

    const error = await failureOf(
      s.executor.execute(payload([{ fileRef: ref(3) }, { path: "missing.csv" }]), s.ctx),
    );

    expect({ code: error.code, message: error.message, retryable: error.retryable }).toEqual({
      code: "PARSE_ERROR",
      message: `All 2 files failed; first: ${ref(3)}: row 2: wrong number of values`,
      retryable: false,
    });
    expect(s.records.calls).toEqual([]);
  });

  it("all failed with one retryable file error → retryable", async () => {
    const s = setup();
    const flaky: FileStore = {
      summarize: () => Promise.reject(new FileStoreError("io")),
      readBytes: (location, options, signal) =>
        location.relativePath === "flaky.csv"
          ? Promise.reject(new FileStoreError("io"))
          : s.files.readBytes(location, options, signal),
    };
    const executor = new FileImportExecutor(
      { files: flaky, uploads: s.uploads, parser: s.parser, records: s.records, clock: new FakeClock() },
      { maxFileBytes: MAX },
    );

    const error = await failureOf(
      executor.execute(payload([{ path: "missing.csv" }, { path: "flaky.csv" }]), s.ctx),
    );

    expect(error).toMatchObject({ code: "FILE_NOT_FOUND", retryable: true });
  });

  it("an unexpected per-file error → EXECUTOR_ERROR for that file, naming only its code", async () => {
    const s = setup();
    s.files.put("files", "orders.json", encode(ORDERS));
    s.files.put("files", "weird.json", encode("[0]"));
    const parse = s.parser.parse.bind(s.parser);
    s.parser.parse = (bytes, format, signal) =>
      new TextDecoder().decode(bytes) === "[0]"
        ? Promise.reject(new TypeError(`cannot read ${MARKER}`))
        : parse(bytes, format, signal);

    const result = await s.executor.execute(
      payload([{ path: "weird.json" }, { path: "orders.json" }]),
      s.ctx,
    );

    expect(result).toMatchObject({
      files: [
        {
          ref: "weird.json",
          status: "failed",
          error: { code: "EXECUTOR_ERROR", message: "FILE_IMPORT failed unexpectedly (TypeError)" },
        },
        { status: "imported" },
      ],
    });
  });

  it("a store failure → EXECUTOR_ERROR, retryable", async () => {
    const s = setup();
    s.files.put("files", "orders.json", encode(ORDERS));
    s.records.failNext = Object.assign(new Error(`insert failed near ${MARKER}`), { code: "P2010" });

    const error = await failureOf(s.executor.execute(payload([{ path: "orders.json" }]), s.ctx));

    expect({ code: error.code, retryable: error.retryable, message: error.message }).toEqual({
      code: "EXECUTOR_ERROR",
      retryable: true,
      message: "FILE_IMPORT failed unexpectedly (P2010)",
    });
  });

  it("superseded → still resolves with the report", async () => {
    const s = setup();
    s.files.put("files", "orders.json", encode(ORDERS));
    await s.records.replaceForAttempt({ runId: RUN_ID, attempt: 5, rows: [] }, new AbortController().signal);

    const result = await s.executor.execute(payload([{ path: "orders.json" }]), s.ctx);

    expect(result).toMatchObject({ succeeded: 1, rowsImported: 2 });
    expect(s.logger.byEvent("task.completed")[0]?.fields).toMatchObject({ stored: "superseded" });
  });

  it("checks the signal between files: an abort after the first stops before the second", async () => {
    const s = setup();
    s.files.put("files", "a.json", encode(ORDERS));
    s.files.put("files", "b.json", encode(ORDERS));
    const controller = new AbortController();
    const reason = new Error("deadline");
    const parse = s.parser.parse.bind(s.parser);
    s.parser.parse = async (bytes, format, signal) => {
      const rows = await parse(bytes, format, signal);
      controller.abort(reason);
      return rows;
    };

    await expect(
      s.executor.execute(payload([{ path: "a.json" }, { path: "b.json" }]), {
        ...s.ctx,
        signal: controller.signal,
      }),
    ).rejects.toBe(reason);
    expect(s.parser.calls).toHaveLength(1);
    expect(s.records.calls).toEqual([]);
  });

  it("SC-007: no row content in logs or messages", async () => {
    const s = setup();
    await s.upload(1, "customers.csv", CUSTOMERS);
    await s.upload(3, "broken.csv", BROKEN);

    const result = await s.executor.execute(payload([{ fileRef: ref(1) }, { fileRef: ref(3) }]), s.ctx);

    expect(JSON.stringify(result)).not.toContain(MARKER);
    expect(JSON.stringify(s.logger.entries)).not.toContain(MARKER);
  });

  it("logs one task.completed record with the counts and stored", async () => {
    const s = setup();
    await s.upload(1, "customers.csv", CUSTOMERS);
    await s.upload(3, "broken.csv", BROKEN);

    await s.executor.execute(payload([{ fileRef: ref(1) }, { fileRef: ref(3) }]), s.ctx);

    expect(s.logger.entries.map((entry) => entry.event)).toEqual(["task.completed"]);
    expect(s.logger.entries[0]?.fields).toEqual({
      type: "FILE_IMPORT",
      durationMs: 0,
      total: 2,
      succeeded: 1,
      failed: 1,
      rowsImported: 3,
      stored: "stored",
    });
  });

  it("logs one task.failed record with failedFiles when every file failed", async () => {
    const s = setup();

    await failureOf(s.executor.execute(payload([{ path: "a.csv" }, { path: "b.csv" }]), s.ctx));

    expect(s.logger.entries.map((entry) => entry.event)).toEqual(["task.failed"]);
    expect(s.logger.entries[0]?.fields).toMatchObject({
      type: "FILE_IMPORT",
      errorCode: "FILE_NOT_FOUND",
      failedFiles: 2,
    });
  });
});
