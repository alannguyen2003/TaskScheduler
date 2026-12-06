// 004 T088 — SC-007, FR-006, FR-007: no task leaks payload data into logs or stored errors. Every
// task type runs, succeeding and failing, with marker values in file content, form values,
// addresses, subject and body. No marker may appear in any log record or in any stored
// `error_message` / `last_error`, and each run has exactly one task.completed or task.failed record
// carrying the correlation fields.
import { createHash } from "node:crypto";
import { PrismaUploadedFileRepository } from "@sta/infrastructure";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ENGINES,
  startHarnessWorker,
  startMailpit,
  startWorkerInfra,
  type HarnessWorker,
  type Mailpit,
  type WorkerInfra,
} from "./support/worker-harness.js";

/** Every marker contains this, in any letter case; addresses are compared lower-cased. */
const MARKER = "s3cret";
const FILE_MARK = "S3CRET-FILE-CONTENT";
const FORM_MARK = "S3CRET-FORM-VALUE";
const SUBJECT_MARK = "S3CRET-SUBJECT";
const BODY_MARK = "S3CRET-BODY";
const ADDRESS_MARK = "s3cret-recipient";

const template = {
  fields: [
    { key: "name", type: "string", required: true },
    { key: "amount", type: "number", required: true },
  ],
  output: { customer: "{{name}}", total: "{{amount}}" },
};

const CORRELATION_FIELDS = ["correlationId", "scheduleId", "runId", "attempt", "engine"];

let infra: WorkerInfra;
let mailpit: Mailpit;

beforeAll(async () => {
  [infra, mailpit] = await Promise.all([
    startWorkerInfra(),
    startMailpit({ allowedRecipients: "@example[.]test$" }),
  ]);
});

afterAll(async () => {
  await Promise.all([infra?.stop(), mailpit?.stop()]);
});

describe.each(ENGINES)("log hygiene: %s engine", (engine) => {
  let worker: HarnessWorker;

  beforeAll(async () => {
    await infra.reset();
    worker = await startHarnessWorker(infra, { engine, realExecutors: true, mailpit });
  });

  afterAll(async () => {
    await worker?.stop();
  });

  it("one task of each type, succeeding and failing → no marker logged or stored; one task record per run", async () => {
    await worker.writeFile("files", "hygiene/read.txt", `${FILE_MARK}\nsecond line\n`);
    await worker.writeFile("files", "hygiene/good.csv", `id,secret\n1,${FILE_MARK}\n`);
    await worker.writeFile("files", "hygiene/broken.csv", `id,secret\n1,${FILE_MARK},extra\n`);
    await worker.writeFile("files", "hygiene/broken.json", `{"${FILE_MARK}": [`);
    const uploadRef = `upl_${"ab".repeat(16)}`;
    const uploaded = Buffer.from(`[{"secret":"${FILE_MARK}"}]`);
    await worker.writeFile("uploads", uploadRef, uploaded);
    await new PrismaUploadedFileRepository(infra.prisma).insertMany([
      {
        fileRef: uploadRef,
        originalName: "hygiene.json",
        sizeBytes: uploaded.length,
        mimeType: "application/json",
        sha256: createHash("sha256").update(uploaded).digest("hex"),
        uploadedAt: new Date(),
      },
    ]);
    const soon = () => new Date(Date.now() + 1000);

    const created = await Promise.all([
      // FILE_READ: the marker in the content, and a missing file (paths may appear in messages).
      worker.create({ type: "FILE_READ", payload: { path: "hygiene/read.txt" }, scheduleAt: soon() }),
      worker.create({ type: "FILE_READ", payload: { path: "hygiene/missing.txt" }, scheduleAt: soon() }),
      // FILE_IMPORT: success with a parse failure among the files, and every file failing.
      worker.create({
        type: "FILE_IMPORT",
        payload: {
          files: [{ path: "hygiene/good.csv" }, { fileRef: uploadRef }, { path: "hygiene/broken.csv" }],
        },
        scheduleAt: soon(),
      }),
      worker.create({
        type: "FILE_IMPORT",
        payload: { files: [{ path: "hygiene/broken.csv" }, { path: "hygiene/broken.json" }] },
        scheduleAt: soon(),
        maxAttempts: 1,
      }),
      // FORM_FILL: success, and a stored payload whose values no longer fit (written directly).
      worker.create({
        type: "FORM_FILL",
        payload: { template, data: { name: FORM_MARK, amount: 42 } },
        scheduleAt: soon(),
      }),
      worker.insertScheduleRow({
        type: "FORM_FILL",
        payload: { template, data: { name: FORM_MARK, amount: FORM_MARK } },
        scheduleAt: soon(),
        maxAttempts: 1,
      }),
      // EMAIL: delivered, and every recipient refused by the SMTP server.
      worker.create({
        type: "EMAIL",
        payload: { to: [`${ADDRESS_MARK}@example.test`], subject: SUBJECT_MARK, body: BODY_MARK },
        scheduleAt: soon(),
      }),
      worker.create({
        type: "EMAIL",
        payload: {
          to: [`${ADDRESS_MARK}@refused.test`],
          subject: SUBJECT_MARK,
          body: BODY_MARK,
          isHtml: true,
        },
        scheduleAt: soon(),
        maxAttempts: 1,
      }),
    ]);

    const runs = await Promise.all(
      created.map(({ runId }) => worker.waitForRunStatus(runId, ["success", "failed"], 20_000)),
    );
    expect(runs.map((run) => run.status)).toEqual([
      "success",
      "failed",
      "success",
      "failed",
      "success",
      "failed",
      "success",
      "failed",
    ]);

    // Stored errors: every run's last_error and every attempt's error_message.
    const runIds = runs.map((run) => run.id);
    const stored = await infra.prisma.taskRun.findMany({
      where: { id: { in: runIds } },
      select: { lastError: true },
    });
    const attempts = await infra.prisma.runAttempt.findMany({
      where: { runId: { in: runIds } },
      select: { errorMessage: true },
    });
    const storedErrors = JSON.stringify([stored, attempts]).toLowerCase();
    expect(storedErrors).toContain("parse_error"); // the failures were stored at all
    expect(storedErrors).not.toContain(MARKER);

    // Logs: every record of the worker, whatever its event.
    const records = worker.logs();
    for (const record of records) {
      expect(JSON.stringify(record).toLowerCase(), String(record.event)).not.toContain(MARKER);
    }

    // Exactly one task record per run (one attempt each), with the correlation fields.
    for (const run of runs) {
      const taskRecords = records.filter(
        (record) =>
          (record.event === "task.completed" || record.event === "task.failed") && record.runId === run.id,
      );
      expect(taskRecords, run.id).toHaveLength(1);
      const [record] = taskRecords;
      for (const field of CORRELATION_FIELDS) expect(record, `${run.id} ${field}`).toHaveProperty(field);
      expect(record!.event).toBe(run.status === "success" ? "task.completed" : "task.failed");
    }
  });
});
