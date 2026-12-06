// 004 T053 — EMAIL end to end (US3), for each engine (Constitution IV), on real PostgreSQL and
// Redis, the production executor, and Mailpit as the only SMTP server (FR-032, FR-040).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ENGINES,
  startHarnessWorker,
  startMailpit,
  startWorkerInfra,
  type HarnessWorker,
  type Mailpit,
  type WorkerInfra,
} from "./support/worker-harness.js";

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

const soon = () => new Date(Date.now() + 1000);

/** Waits until `attempts` of `runId` have finished. */
async function waitForAttempts(worker: HarnessWorker, runId: string, attempts: number) {
  for (let tries = 0; tries < 300; tries += 1) {
    const rows = await worker.attempts(runId);
    if (rows.filter((row) => row.finishedAt !== null).length >= attempts) return rows;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run ${runId} did not finish ${attempts} attempt(s)`);
}

describe.each(ENGINES)("EMAIL: %s engine", (engine) => {
  let worker: HarnessWorker;

  beforeAll(async () => {
    await infra.reset();
    // Retries far enough apart for Mailpit to come back between them (scenario 4).
    worker = await startHarnessWorker(infra, {
      engine,
      realExecutors: true,
      mailpit,
      config: { retryBaseDelayMs: 2000, retryMaxDelayMs: 4000 },
    });
  });

  afterAll(async () => {
    await worker?.stop();
  });

  beforeEach(async () => {
    await mailpit.clear();
  });

  it("US3 scenario 1: 2 to, 1 cc, HTML → exactly one captured message; 3 accepted addresses", async () => {
    const { runId } = await worker.create({
      type: "EMAIL",
      payload: {
        to: ["a@example.test", "b@example.test"],
        cc: ["c@example.test"],
        subject: "Weekly report",
        body: "<h1>Report</h1>",
        isHtml: true,
      },
      scheduleAt: soon(),
    });

    const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

    expect(run.status).toBe("success");
    const result = run.result as { messageId: string; accepted: string[]; rejected: string[] };
    expect([...result.accepted].sort()).toEqual(["a@example.test", "b@example.test", "c@example.test"]);
    expect(result.rejected).toEqual([]);
    const captured = await mailpit.messages();
    expect(captured).toHaveLength(1);
    expect(`<${captured[0]?.messageId}>`).toBe(result.messageId);
    const message = await mailpit.message(captured[0]?.id ?? "");
    expect(message).toMatchObject({ to: ["a@example.test", "b@example.test"], cc: ["c@example.test"] });
    expect(message.html).toContain("<h1>Report</h1>");
    expect(message.headers["X-Run-Id"]).toEqual([runId]);
  });

  it("US3 scenario 2: a plain-text body arrives as text", async () => {
    const { runId } = await worker.create({
      type: "EMAIL",
      payload: { to: ["a@example.test"], subject: "Plain", body: "just words", isHtml: false },
      scheduleAt: soon(),
    });

    expect((await worker.waitForRunStatus(runId, ["success", "failed"])).status).toBe("success");
    const [captured] = await mailpit.messages();
    const message = await mailpit.message(captured?.id ?? "");
    expect(message.text.trim()).toBe("just words");
    expect(message.html).toBe("");
  });

  it("US3 scenario 3: bcc is delivered but not written into the message's headers", async () => {
    const { runId } = await worker.create({
      type: "EMAIL",
      payload: { to: ["a@example.test"], bcc: ["hidden@example.test"], subject: "Bcc", body: "b" },
      scheduleAt: soon(),
    });

    const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

    expect(run.status).toBe("success");
    expect((run.result as { accepted: string[] }).accepted).toContain("hidden@example.test");
    const [captured] = await mailpit.messages();
    const message = await mailpit.message(captured?.id ?? "");
    expect(message.bcc).toEqual(["hidden@example.test"]);
    expect(message.clientHeaders).not.toContain("bcc");
  });

  it("US3 scenario 4: Mailpit down → MAIL_SEND_FAILED; back up → a later attempt sends exactly one message", async () => {
    await mailpit.pause();
    let restarted = false;
    try {
      const { runId } = await worker.create({
        type: "EMAIL",
        payload: { to: ["a@example.test"], subject: "Retry", body: "r" },
        scheduleAt: soon(),
        maxAttempts: 5,
      });

      const [first] = await waitForAttempts(worker, runId, 1);
      expect(first).toMatchObject({ attemptNo: 1, errorCode: "MAIL_SEND_FAILED" });
      await mailpit.start();
      restarted = true;

      const run = await worker.waitForRunStatus(runId, ["success", "failed"], 30_000);
      expect(run.status).toBe("success");
      expect(run.attemptCount).toBeGreaterThanOrEqual(2);
      const captured = await mailpit.messages();
      expect(captured).toHaveLength(1);
      expect((await mailpit.message(captured[0]?.id ?? "")).headers["X-Run-Id"]).toEqual([runId]);
    } finally {
      if (!restarted) await mailpit.start();
    }
  }, 60_000);

  it("US3 scenario 6: every recipient refused → MAIL_REJECTED after one attempt", async () => {
    const { runId } = await worker.create({
      type: "EMAIL",
      payload: { to: ["x@refused.test", "y@refused.test"], subject: "Nobody", body: "n" },
      scheduleAt: soon(),
      maxAttempts: 3,
    });

    const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

    expect(run).toMatchObject({
      status: "failed",
      attemptCount: 1,
      lastError: { code: "MAIL_REJECTED", retryable: false },
    });
    expect(JSON.stringify(run.lastError)).not.toContain("refused.test");
    expect(await mailpit.messages()).toHaveLength(0);
  });
});
