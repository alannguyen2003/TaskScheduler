// 004 T085 — SC-008, FR-041: an accepted upload can be imported by reference at once. The api runs
// in-process on the harness's PostgreSQL, Redis and upload area; the schedule is created through
// `POST /api/schedules` and run by the worker, for each engine.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../../api/test/support/create-test-app.js";
import {
  ENGINES,
  startHarnessWorker,
  startWorkerInfra,
  type HarnessWorker,
  type WorkerInfra,
} from "./support/worker-harness.js";

const sample = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../../samples/files/${name}`, import.meta.url)));

let infra: WorkerInfra;

beforeAll(async () => {
  infra = await startWorkerInfra();
});

afterAll(async () => {
  await infra?.stop();
});

describe.each(ENGINES)("upload, then import by reference: %s engine", (engine) => {
  let worker: HarnessWorker;
  let api: TestApp;

  beforeAll(async () => {
    await infra.reset();
    worker = await startHarnessWorker(infra, { engine, realExecutors: true });
    api = await createTestApp({
      config: {
        databaseUrl: infra.databaseUrl,
        redisUrl: infra.redisUrl,
        schedulerEngine: engine,
        uploadsDir: worker.areas!.uploads,
      },
    });
  });

  afterAll(async () => {
    await api?.close();
    await worker?.stop();
  });

  it("POST /api/files with customers.csv and orders.json, then a FILE_IMPORT of both → success with 5 rows", async () => {
    const uploaded = await api.http
      .post("/api/files")
      .attach("files", sample("customers.csv"), { filename: "customers.csv", contentType: "text/csv" })
      .attach("files", sample("orders.json"), { filename: "orders.json", contentType: "application/json" });
    expect(uploaded.status).toBe(201);
    // The worker does not depend on @sta/contracts; the api e2e test parses the full schema.
    const refs = (uploaded.body as { files: { fileRef: string }[] }).files.map((file) => file.fileRef);
    expect(refs).toHaveLength(2);
    for (const ref of refs) expect(ref).toMatch(/^upl_[0-9a-f]{32}$/);

    const created = await api.http.post("/api/schedules").send({
      type: "FILE_IMPORT",
      payload: { files: refs.map((fileRef) => ({ fileRef })), dataset: "sales" },
      scheduleAt: new Date(Date.now() + 1000).toISOString(),
    });
    expect(created.status).toBe(201);
    const scheduleId = (created.body as { id: string }).id;
    const { id: runId } = await infra.prisma.taskRun.findFirstOrThrow({ where: { scheduleId } });

    const run = await worker.waitForRunStatus(runId, ["success", "failed"], 20_000);

    expect(run.status).toBe("success");
    expect(run.result).toEqual({
      total: 2,
      succeeded: 2,
      failed: 0,
      rowsImported: 5,
      files: [
        { ref: refs[0], status: "imported", rows: 3 },
        { ref: refs[1], status: "imported", rows: 2 },
      ],
    });
    expect(await infra.prisma.importedRecord.count({ where: { runId, dataset: "sales" } })).toBe(5);
  });
});
