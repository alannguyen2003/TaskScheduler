// 004 T044 — FORM_FILL end to end (US2), for each engine (Constitution IV), on real PostgreSQL and
// Redis with the production executor.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ENGINES,
  startHarnessWorker,
  startWorkerInfra,
  type HarnessWorker,
  type WorkerInfra,
} from "./support/worker-harness.js";

const invoiceTemplate = {
  fields: [
    { key: "name", type: "string", required: true },
    { key: "amount", type: "number", required: true },
    { key: "currency", type: "string", required: false, default: "VND" },
  ],
  output: { customer: "{{name}}", invoice: { total: "{{amount}}", currency: "{{currency}}" } },
};

let infra: WorkerInfra;

beforeAll(async () => {
  infra = await startWorkerInfra();
});

afterAll(async () => {
  await infra?.stop();
});

describe.each(ENGINES)("FORM_FILL: %s engine", (engine) => {
  let worker: HarnessWorker;

  beforeAll(async () => {
    await infra.reset();
    worker = await startHarnessWorker(infra, { engine, realExecutors: true });
  });

  afterAll(async () => {
    await worker?.stop();
  });

  it("US2 scenario 1: the invoice example → its exact output, total kept a number", async () => {
    const { runId } = await worker.create({
      type: "FORM_FILL",
      payload: { template: invoiceTemplate, data: { name: "Nguyen Van A", amount: 150000 } },
      scheduleAt: new Date(Date.now() + 1000),
    });

    const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

    expect(run.status).toBe("success");
    expect(run.result).toEqual({
      output: { customer: "Nguyen Van A", invoice: { total: 150000, currency: "VND" } },
    });
  });

  it("US2 scenario 4: a stored payload whose data no longer fits → TEMPLATE_FIELD_MISSING after one attempt", async () => {
    // The api refuses this payload, so it is written straight to the database.
    const { runId } = await worker.insertScheduleRow({
      type: "FORM_FILL",
      payload: { template: invoiceTemplate, data: { amount: "S3CRET-VALUE" } },
      scheduleAt: new Date(Date.now() + 1000),
      maxAttempts: 3,
    });

    const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

    expect(run).toMatchObject({
      status: "failed",
      attemptCount: 1,
      lastError: {
        code: "TEMPLATE_FIELD_MISSING",
        message: "Missing fields: name; invalid fields: amount",
        retryable: false,
      },
    });
    expect(JSON.stringify(run.lastError)).not.toContain("S3CRET-VALUE");
  });
});
