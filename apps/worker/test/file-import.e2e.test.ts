// 004 T083 — FILE_IMPORT end to end (US4 scenarios 5, 6, 7 and 9, SC-004, SC-005, FR-017), for each
// engine (Constitution IV), on real PostgreSQL and Redis with the production executor, the real
// parser and repositories, and real temp read and upload areas.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CryptoFileRefGenerator, PrismaUploadedFileRepository } from "@sta/infrastructure";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ENGINES,
  startHarnessWorker,
  startWorkerInfra,
  type HarnessWorker,
  type WorkerInfra,
} from "./support/worker-harness.js";

const CUSTOMERS = "id,name,city\n1,Ann,Hanoi\n2,Bob,Hue\n3,Cao,Da Nang\n";
const ORDERS = JSON.stringify([
  { id: 10, total: 12.5 },
  { id: 11, total: 7 },
]);
/** Row 2 has one value too many. */
const BROKEN = "id,name\n1,Ann\n2,Bob,extra\n3,Cao\n";

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const refs = new CryptoFileRefGenerator();

let infra: WorkerInfra;

beforeAll(async () => {
  infra = await startWorkerInfra();
});

afterAll(async () => {
  await infra?.stop();
});

describe.each(ENGINES)("FILE_IMPORT: %s engine", (engine) => {
  let worker: HarnessWorker;

  beforeAll(async () => {
    await infra.reset();
    worker = await startHarnessWorker(infra, { engine, realExecutors: true });
  });

  afterAll(async () => {
    await worker?.stop();
  });

  /** An upload as `POST /api/files` leaves it: the file under its reference and its row. */
  async function upload(originalName: string, content: string): Promise<string> {
    const fileRef = refs.next();
    const bytes = Buffer.from(content);
    await worker.writeFile("uploads", fileRef, bytes);
    await new PrismaUploadedFileRepository(infra.prisma).insertMany([
      {
        fileRef,
        originalName,
        sizeBytes: bytes.length,
        mimeType: "text/plain",
        sha256: sha256(bytes),
        uploadedAt: new Date(),
      },
    ]);
    return fileRef;
  }

  async function runImport(
    payload: Record<string, unknown>,
    options: { timeoutMs?: number; waitMs?: number } = {},
  ) {
    const { runId } = await worker.create({
      type: "FILE_IMPORT",
      payload,
      scheduleAt: new Date(Date.now() + 500),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
    const run = await worker.waitForRunStatus(runId, ["success", "failed"], options.waitMs);
    return { runId, run };
  }

  const storedRows = (runId: string) =>
    infra.prisma.importedRecord.findMany({ where: { runId }, orderBy: { id: "asc" } });

  it("scenario 5: 2 valid uploads and a broken path → success with the exact per-file report and rows", async () => {
    await worker.writeFile("files", "imports/broken.csv", BROKEN);
    const customers = await upload("customers.csv", CUSTOMERS);
    const orders = await upload("orders.json", ORDERS);

    const { runId, run } = await runImport({
      files: [{ fileRef: customers }, { fileRef: orders }, { path: "imports/broken.csv" }],
      dataset: "crm",
    });

    expect(run.status).toBe("success");
    expect(run.result).toEqual({
      total: 3,
      succeeded: 2,
      failed: 1,
      rowsImported: 5,
      files: [
        { ref: customers, status: "imported", rows: 3 },
        { ref: orders, status: "imported", rows: 2 },
        {
          ref: "imports/broken.csv",
          status: "failed",
          error: { code: "PARSE_ERROR", message: "imports/broken.csv: row 2: wrong number of values" },
        },
      ],
    });
    const rows = await storedRows(runId);
    expect(
      rows.map(({ sourceFile, rowNumber, dataset, data, attemptNo }) => ({
        sourceFile,
        rowNumber,
        dataset,
        data,
        attemptNo,
      })),
    ).toEqual([
      {
        sourceFile: customers,
        rowNumber: 1,
        dataset: "crm",
        data: { id: "1", name: "Ann", city: "Hanoi" },
        attemptNo: 1,
      },
      {
        sourceFile: customers,
        rowNumber: 2,
        dataset: "crm",
        data: { id: "2", name: "Bob", city: "Hue" },
        attemptNo: 1,
      },
      {
        sourceFile: customers,
        rowNumber: 3,
        dataset: "crm",
        data: { id: "3", name: "Cao", city: "Da Nang" },
        attemptNo: 1,
      },
      { sourceFile: orders, rowNumber: 1, dataset: "crm", data: { id: 10, total: 12.5 }, attemptNo: 1 },
      { sourceFile: orders, rowNumber: 2, dataset: "crm", data: { id: 11, total: 7 }, attemptNo: 1 },
    ]);
    // None of the broken file's rows are stored.
    expect(rows.some((row) => row.sourceFile === "imports/broken.csv")).toBe(false);
  });

  it("scenario 6: every file fails → failed after one attempt with the first file's error and the count", async () => {
    const unknown = refs.next();
    await worker.writeFile("files", "imports/broken-2.csv", BROKEN);

    const { runId, run } = await runImport({
      files: [{ fileRef: unknown }, { path: "imports/broken-2.csv" }],
    });

    expect(run).toMatchObject({
      status: "failed",
      attemptCount: 1,
      lastError: {
        code: "FILE_NOT_FOUND",
        message: `All 2 files failed; first: File not found: ${unknown}`,
        retryable: false,
      },
    });
    expect(await storedRows(runId)).toEqual([]);
  });

  it("scenario 7: an unknown upload reference is reported as failed with FILE_NOT_FOUND", async () => {
    const unknown = refs.next();
    const customers = await upload("customers.csv", CUSTOMERS);

    const { run } = await runImport({ files: [{ fileRef: customers }, { fileRef: unknown }] });

    expect(run.status).toBe("success");
    expect(run.result).toMatchObject({
      total: 2,
      succeeded: 1,
      failed: 1,
      rowsImported: 3,
      files: [
        { ref: customers, status: "imported", rows: 3 },
        {
          ref: unknown,
          status: "failed",
          error: { code: "FILE_NOT_FOUND", message: `File not found: ${unknown}` },
        },
      ],
    });
  });

  it("scenario 9: format auto parses .csv and .json by extension, anything else by its first non-blank character", async () => {
    // A .csv whose first character is "[" is still CSV; an upload named .txt starting with "[" is JSON.
    await worker.writeFile("files", "auto/bracket.csv", "[col]\nv1\nv2\n");
    await worker.writeFile("files", "auto/list.json", '[{"a":1}]');
    await worker.writeFile("files", "auto/table.dat", "k\n1\n2\n3\n");
    const jsonText = await upload("rows.txt", '  \n [{"k":1},{"k":2}]');

    const { runId, run } = await runImport({
      files: [
        { path: "auto/bracket.csv" },
        { path: "auto/list.json" },
        { path: "auto/table.dat" },
        { fileRef: jsonText },
      ],
      format: "auto",
    });

    expect(run.status).toBe("success");
    expect(run.result).toMatchObject({ succeeded: 4, failed: 0, rowsImported: 8 });
    const data = (await storedRows(runId)).map((row) => [row.sourceFile, row.data]);
    expect(data).toEqual([
      ["auto/bracket.csv", { "[col]": "v1" }],
      ["auto/bracket.csv", { "[col]": "v2" }],
      ["auto/list.json", { a: 1 }],
      ["auto/table.dat", { k: "1" }],
      ["auto/table.dat", { k: "2" }],
      ["auto/table.dat", { k: "3" }],
      [jsonText, { k: 1 }],
      [jsonText, { k: 2 }],
    ]);
  });

  it("SC-004: 20 files with a known mix → exact per-file counts; stored rows equal rowsImported", async () => {
    const entries: Record<string, string>[] = [];
    const expected: Record<string, unknown>[] = [];
    for (let i = 0; i < 20; i += 1) {
      const kind = i % 5; // 0–2: CSV with i+1 rows, 3: JSON with i rows, 4: broken CSV or unknown ref
      if (kind <= 2) {
        const path = `mix/good-${i}.csv`;
        const lines = Array.from({ length: i + 1 }, (_, n) => `${n},value-${n}`);
        await worker.writeFile("files", path, `n,v\n${lines.join("\n")}\n`);
        entries.push({ path });
        expected.push({ ref: path, status: "imported", rows: i + 1 });
      } else if (kind === 3) {
        const fileRef = await upload(
          `good-${i}.json`,
          JSON.stringify(Array.from({ length: i }, (_, n) => ({ n }))),
        );
        entries.push({ fileRef });
        expected.push({ ref: fileRef, status: "imported", rows: i });
      } else if (i % 10 === 4) {
        const path = `mix/broken-${i}.csv`;
        await worker.writeFile("files", path, BROKEN);
        entries.push({ path });
        expected.push({
          ref: path,
          status: "failed",
          error: { code: "PARSE_ERROR", message: `${path}: row 2: wrong number of values` },
        });
      } else {
        const fileRef = refs.next();
        entries.push({ fileRef });
        expected.push({
          ref: fileRef,
          status: "failed",
          error: { code: "FILE_NOT_FOUND", message: `File not found: ${fileRef}` },
        });
      }
    }
    const rowsImported = expected.reduce((sum, entry) => sum + ((entry.rows as number | undefined) ?? 0), 0);

    const { runId, run } = await runImport({ files: entries });

    expect(run.status).toBe("success");
    expect(run.result).toEqual({ total: 20, succeeded: 16, failed: 4, rowsImported, files: expected });
    expect(await infra.prisma.importedRecord.count({ where: { runId } })).toBe(rowsImported);
  });

  it.runIf(engine === "bullmq")(
    "SC-005: 20 files of 1 MB each → success within the default 60 s timeout",
    async () => {
      const entries: { path: string }[] = [];
      let expectedRows = 0;
      for (let i = 0; i < 20; i += 1) {
        const header = "id,customer,email,amount,note\n";
        const lines: string[] = [];
        let size = header.length;
        for (let n = 0; size < 1024 * 1024; n += 1) {
          const line = `${n},customer-${i}-${n},user${n}@example.test,${(n * 1.25).toFixed(2)},${"x".repeat(40)}\n`;
          lines.push(line);
          size += line.length;
        }
        expectedRows += lines.length;
        const path = `big/part-${i}.csv`;
        await worker.writeFile("files", path, header + lines.join(""));
        entries.push({ path });
      }

      const { runId, run } = await runImport({ files: entries }, { timeoutMs: 60_000, waitMs: 90_000 });

      expect(run.status).toBe("success");
      expect(run.result).toMatchObject({ succeeded: 20, failed: 0, rowsImported: expectedRows });
      const [attempt] = await worker.attempts(runId);
      expect(attempt!.finishedAt!.getTime() - attempt!.startedAt.getTime()).toBeLessThan(60_000);
    },
    120_000,
  );

  it("FR-017: two schedules importing the same upload each succeed with their own rows; the file is unchanged", async () => {
    const shared = await upload("customers.csv", CUSTOMERS);
    const path = join(worker.areas!.uploads, shared);
    const before = readFileSync(path);

    const [first, second] = await Promise.all([
      runImport({ files: [{ fileRef: shared }] }),
      runImport({ files: [{ fileRef: shared }] }),
    ]);

    expect(first.run.status).toBe("success");
    expect(second.run.status).toBe("success");
    expect(first.runId).not.toBe(second.runId);
    expect(await infra.prisma.importedRecord.count({ where: { runId: first.runId } })).toBe(3);
    expect(await infra.prisma.importedRecord.count({ where: { runId: second.runId } })).toBe(3);
    const after = readFileSync(path);
    expect(after).toEqual(before);
    const row = await infra.prisma.uploadedFile.findUniqueOrThrow({ where: { id: shared } });
    expect(sha256(after)).toBe(row.sha256);
  });
});
