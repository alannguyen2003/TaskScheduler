// 004 T083 — US4 scenario 8 (SC-004, FR-024): attempt 1 parses the earlier files, then times out on
// the last one; attempt 2 succeeds, and the run's stored rows are exactly one copy, all from
// attempt 2. The late-finisher case is covered by the repository contract R3.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FILE_STORE } from "@sta/application";
import { BlockOnceFileStore } from "@sta/application/testing";
import { LocalFileStore } from "@sta/infrastructure";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ENGINES,
  startHarnessWorker,
  startWorkerInfra,
  type HarnessWorker,
  type WorkerInfra,
} from "./support/worker-harness.js";

let infra: WorkerInfra;
const root = mkdtempSync(join(tmpdir(), "sta-import-retry-"));

beforeAll(async () => {
  infra = await startWorkerInfra();
});

afterAll(async () => {
  await infra?.stop();
  rmSync(root, { recursive: true, force: true });
});

describe.each(ENGINES)("FILE_IMPORT retry after a timeout: %s engine", (engine) => {
  let worker: HarnessWorker;
  let store: BlockOnceFileStore;

  beforeAll(async () => {
    await infra.reset();
    const areas = { files: join(root, engine, "files"), uploads: join(root, engine, "uploads") };
    mkdirSync(areas.files, { recursive: true });
    mkdirSync(areas.uploads, { recursive: true });
    // The worker reads the real areas through the wrapper, which blocks the last file once.
    store = new BlockOnceFileStore(new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads }), {
      area: "files",
      relativePath: "retry/last.csv",
    });
    worker = await startHarnessWorker(infra, {
      engine,
      realExecutors: true,
      areas,
      overrides: [{ token: FILE_STORE, value: store }],
    });
    await worker.writeFile("files", "retry/first.csv", "id\n1\n2\n");
    await worker.writeFile("files", "retry/second.json", '[{"id":3}]');
    await worker.writeFile("files", "retry/last.csv", "id\n4\n5\n6\n");
  });

  afterAll(async () => {
    await worker?.stop();
  });

  it("attempt 1 times out on the last file; attempt 2 succeeds with exactly one copy of each row", async () => {
    const { runId } = await worker.create({
      type: "FILE_IMPORT",
      payload: {
        files: [{ path: "retry/first.csv" }, { path: "retry/second.json" }, { path: "retry/last.csv" }],
      },
      scheduleAt: new Date(Date.now() + 500),
      timeoutMs: 1000,
      maxAttempts: 3,
    });

    const run = await worker.waitForRunStatus(runId, ["success", "failed"], 20_000);

    expect(store.hasBlocked).toBe(true);
    expect(run).toMatchObject({ status: "success", attemptCount: 2 });
    expect(run.result).toMatchObject({ total: 3, succeeded: 3, failed: 0, rowsImported: 6 });
    expect(await worker.attempts(runId)).toMatchObject([
      { attemptNo: 1, outcome: "timeout" },
      { attemptNo: 2, outcome: "success" },
    ]);
    const rows = await infra.prisma.importedRecord.findMany({ where: { runId }, orderBy: { id: "asc" } });
    expect(rows.map((row) => [row.attemptNo, row.sourceFile, row.rowNumber])).toEqual([
      [2, "retry/first.csv", 1],
      [2, "retry/first.csv", 2],
      [2, "retry/second.json", 1],
      [2, "retry/last.csv", 1],
      [2, "retry/last.csv", 2],
      [2, "retry/last.csv", 3],
    ]);
  });
});
