import { InvalidUploadError, UnsupportedFileTypeError, UploadTooLargeError } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../../testing/fake-clock.js";
import { InMemoryFileStore, InMemoryUploadStore } from "../../testing/in-memory-file-store.js";
import { InMemoryLogger } from "../../testing/in-memory-logger.js";
import { InMemoryUploadedFiles } from "../../testing/in-memory-uploaded-files.js";
import { SequentialFileRefGenerator } from "../../testing/sequential-file-ref-generator.js";
import { UploadFiles, type UploadFilesInput } from "./upload-files.js";

// 004 T073: upload intake (FR-013–FR-016, research R12, data-model §2.2).

const MB = 1024 * 1024;
const NOW = new Date("2026-12-06T03:04:05.678Z");
const encode = (text: string) => new TextEncoder().encode(text);
const ref = (n: number) => `upl_${n.toString(16).padStart(32, "0")}`;

function setup(options: { maxFiles?: number; maxBytes?: number } = {}) {
  const files = new InMemoryFileStore();
  const uploads = new InMemoryUploadStore(files);
  const repository = new InMemoryUploadedFiles();
  const logger = new InMemoryLogger();
  const useCase = new UploadFiles(
    { uploads, files: repository, refs: new SequentialFileRefGenerator(), clock: new FakeClock(NOW), logger },
    { maxFiles: options.maxFiles ?? 20, maxBytes: options.maxBytes ?? 10 * MB },
  );
  /** Stages a temp file as multer would and describes it as the controller would. */
  const file = (originalName: string, content: string, declaredType = "") => ({
    tempId: uploads.addTemp(encode(content)),
    originalName,
    declaredType,
    sizeBytes: encode(content).byteLength,
  });
  return { useCase, files, uploads, repository, logger, file };
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the upload to fail");
}

/** Nothing stored (I2): no row, no committed file, no temp file left. */
function expectNothingStored({ files, uploads, repository }: ReturnType<typeof setup>) {
  expect(repository.all()).toEqual([]);
  expect(files.list("uploads")).toEqual([]);
  expect(uploads.temps()).toEqual([]);
}

describe("UploadFiles", () => {
  it("2 files → the response in order with canonical types; rows at clock.now(); files readable by reference", async () => {
    const s = setup();
    const input: UploadFilesInput = {
      files: [
        s.file("customers.csv", "name\nAn\n", "application/vnd.ms-excel"),
        s.file("orders.JSON", "[]", ""),
      ],
    };

    const output = await s.useCase.execute(input);

    expect(output).toEqual({
      files: [
        { fileRef: ref(1), originalName: "customers.csv", sizeBytes: 8, mimeType: "text/csv" },
        { fileRef: ref(2), originalName: "orders.JSON", sizeBytes: 2, mimeType: "application/json" },
      ],
    });
    expect(s.repository.all()).toEqual([
      expect.objectContaining({
        fileRef: ref(1),
        originalName: "customers.csv",
        mimeType: "text/csv",
        uploadedAt: NOW,
      }),
      expect.objectContaining({ fileRef: ref(2), sizeBytes: 2, uploadedAt: NOW }),
    ]);
    expect(s.repository.all()[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const read = await s.files.readBytes(
      { area: "uploads", relativePath: ref(1) },
      { maxBytes: MB },
      new AbortController().signal,
    );
    expect(new TextDecoder().decode(read)).toBe("name\nAn\n");
    expect(s.uploads.temps()).toEqual([]);
  });

  it("0 files → InvalidUploadError", async () => {
    const s = setup();

    expect(await failureOf(s.useCase.execute({ files: [] }))).toBeInstanceOf(InvalidUploadError);
    expectNothingStored(s);
  });

  it("more than the maximum → InvalidUploadError, every temp file discarded", async () => {
    const s = setup({ maxFiles: 2 });
    const files = [s.file("a.csv", "a"), s.file("b.csv", "b"), s.file("c.csv", "c")];

    const error = await failureOf(s.useCase.execute({ files }));

    expect(error).toBeInstanceOf(InvalidUploadError);
    expect(error).toMatchObject({ details: [{ path: "files", message: "must have 1 to 2 files" }] });
    expectNothingStored(s);
  });

  it("H1: one bad extension among good files → UnsupportedFileTypeError; nothing stored", async () => {
    const s = setup();
    const files = [s.file("a.csv", "a"), s.file("setup.exe", "MZ"), s.file("c.json", "[]")];

    const error = await failureOf(s.useCase.execute({ files }));

    expect(error).toBeInstanceOf(UnsupportedFileTypeError);
    expect(error).toMatchObject({ details: [{ path: "files[1]" }] });
    expectNothingStored(s);
  });

  it("a declared type that contradicts the extension → UnsupportedFileTypeError; nothing stored", async () => {
    const s = setup();

    const error = await failureOf(s.useCase.execute({ files: [s.file("a.csv", "a", "application/json")] }));

    expect(error).toBeInstanceOf(UnsupportedFileTypeError);
    expectNothingStored(s);
  });

  it("an oversize file → UploadTooLargeError; nothing stored", async () => {
    const s = setup({ maxBytes: 4 });

    const error = await failureOf(
      s.useCase.execute({ files: [s.file("a.csv", "1234"), s.file("b.csv", "12345")] }),
    );

    expect(error).toBeInstanceOf(UploadTooLargeError);
    expect(error).toMatchObject({ details: [{ path: "files[1]" }] });
    expectNothingStored(s);
  });

  it("insertMany failing → committed files removed and the error rethrown", async () => {
    const s = setup();
    const fault = new Error("database down");
    s.repository.failNextInsert = fault;

    expect(await failureOf(s.useCase.execute({ files: [s.file("a.csv", "a"), s.file("b.csv", "b")] }))).toBe(
      fault,
    );
    expectNothingStored(s);
  });

  it("a commit failing midway → earlier commits removed, the rest discarded, the error rethrown", async () => {
    const s = setup();
    const files = [s.file("a.csv", "a"), s.file("b.csv", "b"), s.file("c.csv", "c")];
    const fault = new Error("disk full");
    const commit = s.uploads.commit.bind(s.uploads);
    let calls = 0;
    s.uploads.commit = (tempId, fileRef) => {
      calls += 1;
      return calls === 2 ? Promise.reject(fault) : commit(tempId, fileRef);
    };

    expect(await failureOf(s.useCase.execute({ files }))).toBe(fault);
    expectNothingStored(s);
  });

  it("normalises the original name: control characters stripped, NFC, at most 255 characters", async () => {
    const s = setup();
    const decomposed = "kha\u0301ch-ha\u0300ng";
    const long = `${"x".repeat(300)}.csv`;

    const output = await s.useCase.execute({
      files: [s.file(`${decomposed}\u0000\u001f\u007f.csv`, "a"), s.file(long, "b")],
    });

    expect(output.files[0]?.originalName).toBe("khách-hàng.csv");
    expect(output.files[0]?.originalName).toBe("khách-hàng.csv".normalize("NFC"));
    expect(Array.from(output.files[1]?.originalName ?? "")).toHaveLength(255);
    expect(s.repository.all().map((row) => row.originalName)).toEqual(
      output.files.map((entry) => entry.originalName),
    );
  });

  it("logs files.uploaded with count and totalBytes, never names", async () => {
    const s = setup();

    await s.useCase.execute({ files: [s.file("S3CRET-a.csv", "abc"), s.file("S3CRET-b.txt", "de")] });

    expect(s.logger.byEvent("files.uploaded").map((entry) => entry.fields)).toEqual([
      { count: 2, totalBytes: 5 },
    ]);
    expect(JSON.stringify(s.logger.entries)).not.toContain("S3CRET");
  });

  it("logs files.upload_rejected with the reason and count, never names", async () => {
    const s = setup({ maxFiles: 1, maxBytes: 2 });

    await failureOf(s.useCase.execute({ files: [] }));
    await failureOf(s.useCase.execute({ files: [s.file("S3CRET.exe", "a")] }));
    await failureOf(s.useCase.execute({ files: [s.file("S3CRET.csv", "abc")] }));

    expect(s.logger.byEvent("files.upload_rejected").map((entry) => entry.fields)).toEqual([
      { reason: "count", count: 0 },
      { reason: "type", count: 1 },
      { reason: "size", count: 1 },
    ]);
    expect(JSON.stringify(s.logger.entries)).not.toContain("S3CRET");
  });
});
