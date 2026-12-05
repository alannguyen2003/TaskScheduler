// 003 T042 — execution flows end to end, for each engine (Constitution IV) and each task type
// (Constitution V), on real PostgreSQL and Redis with the stub executors.
// US1: a due one-off runs once, on time, is fully recorded, and completes its schedule; a repeated
// hand-off of the same attempt executes nothing again.
// US2 (T064): retries with backoff, giving up, and timeouts, with a scripted executor.
import { SAMPLE_PAYLOADS, Script, ScriptedExecutor } from "@sta/application/testing";
import { TASK_TYPES } from "@sta/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ENGINES,
  startHarnessWorker,
  startWorkerInfra,
  type HarnessWorker,
  type WorkerInfra,
} from "./support/worker-harness.js";

let infra: WorkerInfra;

beforeAll(async () => {
  infra = await startWorkerInfra();
});

afterAll(async () => {
  await infra?.stop();
});

describe.each(ENGINES)("execution flows: %s engine", (engine) => {
  describe("US1: due runs execute on time, once, and are recorded", () => {
    let worker: HarnessWorker;

    beforeAll(async () => {
      await infra.reset();
      worker = await startHarnessWorker(infra, { engine });
    });

    afterAll(async () => {
      await worker?.stop();
    });

    const created = new Map<string, { scheduleId: string; runId: string; dueAt: Date }>();

    beforeAll(async () => {
      const dueAt = new Date(Date.now() + 2000);
      for (const type of TASK_TYPES) {
        const ids = await worker.create({ type, payload: SAMPLE_PAYLOADS[type], scheduleAt: dueAt });
        created.set(type, { ...ids, dueAt });
      }
    });

    it.each(TASK_TYPES)(
      "%s: a one-off due in 2 s ends as success with the stub's result, one attempt, and a completed schedule",
      async (type) => {
        const { scheduleId, runId, dueAt } = created.get(type)!;

        const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

        expect(run.status).toBe("success");
        expect(run.result).toEqual({ stub: true, type, runId, attempt: 1 });
        expect(run.nextAttemptAt).toBeNull();
        const attempts = await worker.attempts(runId);
        expect(attempts).toHaveLength(1);
        const [attempt] = attempts;
        expect(attempt).toMatchObject({ attemptNo: 1, outcome: "success", errorCode: null });
        expect(attempt!.dueAt.getTime()).toBe(dueAt.getTime());
        expect(attempt!.startedAt.getTime()).toBeGreaterThanOrEqual(dueAt.getTime());
        expect(attempt!.finishedAt!.getTime()).toBeGreaterThanOrEqual(attempt!.startedAt.getTime());
        expect(attempt!.lagMs).toBeGreaterThanOrEqual(0);
        expect(attempt!.lagMs).toBeLessThan(2000);
        expect(await worker.scheduleStatus(scheduleId)).toBe("completed");
      },
    );

    it("a repeated hand-off of the same run and attempt executes nothing again", async () => {
      const { runId } = created.get("EMAIL")!;
      await worker.waitForRunStatus(runId, "success");
      // A hand-off while the first delivery is still being completed is a no-op (P1); wait it out.
      await worker.waitForDeliveryReleased(runId, 1);
      const startedBefore = worker.logger
        .byEvent("run.attempt_started")
        .filter((entry) => entry.fields.runId === runId).length;

      await worker.engine.scheduleRun({
        runId,
        attempt: 1,
        dueAt: new Date(Date.now() - 1000),
        correlationId: "corr-manual-redelivery",
      });

      const skipped = () =>
        worker.logger.byEvent("run.delivery_skipped").filter((entry) => entry.fields.runId === runId);
      await expect.poll(() => skipped().length, { timeout: 10_000, interval: 50 }).toBe(1);
      // A completed one-off fails eligibility first (beginAttempt rule 1), before "run not open".
      expect(["schedule_not_active", "run_not_open"]).toContain(skipped()[0]?.fields.reason);
      expect(await worker.attempts(runId)).toHaveLength(1);
      expect(
        worker.logger.byEvent("run.attempt_started").filter((entry) => entry.fields.runId === runId),
      ).toHaveLength(startedBefore);
    });
  });

  describe("US2: failed attempts are retried with backoff, then given up", () => {
    const executor = new ScriptedExecutor();
    let worker: HarnessWorker;

    beforeAll(async () => {
      await infra.reset();
      worker = await startHarnessWorker(infra, {
        engine,
        executors: executor.asRegistry(),
        config: { retryBaseDelayMs: 100, retryMaxDelayMs: 1000 },
      });
    });

    afterAll(async () => {
      await worker?.stop();
    });

    const createDueSoon = (timeoutMs?: number) =>
      worker.create({
        type: "EMAIL",
        payload: SAMPLE_PAYLOADS.EMAIL,
        scheduleAt: new Date(Date.now() + 300),
        maxAttempts: 3,
        ...(timeoutMs ? { timeoutMs } : {}),
      });

    it("retryable twice, then success → 3 attempts and a successful run", async () => {
      executor.script(Script.failRetryable(), Script.failRetryable(), Script.succeed({ sent: true }));
      const { scheduleId, runId } = await createDueSoon();

      const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

      expect(run).toMatchObject({ status: "success", attemptCount: 3, result: { sent: true } });
      const attempts = await worker.attempts(runId);
      expect(attempts.map((a) => [a.attemptNo, a.outcome])).toEqual([
        [1, "failed"],
        [2, "failed"],
        [3, "success"],
      ]);
      // Each retry is due after the previous attempt finished (equal-jitter backoff, base 100 ms).
      for (const [previous, next] of [
        [attempts[0], attempts[1]],
        [attempts[1], attempts[2]],
      ] as const) {
        expect(next!.dueAt.getTime()).toBeGreaterThan(previous!.finishedAt!.getTime());
        expect(next!.startedAt.getTime()).toBeGreaterThanOrEqual(next!.dueAt.getTime());
      }
      expect(await worker.scheduleStatus(scheduleId)).toBe("completed");
    });

    it("always retryable → failed after maxAttempts", async () => {
      executor.script(
        Script.failRetryable("SMTP_DOWN"),
        Script.failRetryable("SMTP_DOWN"),
        Script.failRetryable("SMTP_DOWN"),
      );
      const { scheduleId, runId } = await createDueSoon();

      const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

      expect(run).toMatchObject({ status: "failed", attemptCount: 3 });
      expect(run.lastError).toMatchObject({ code: "SMTP_DOWN", retryable: true });
      expect(await worker.attempts(runId)).toHaveLength(3);
      expect(await worker.scheduleStatus(scheduleId)).toBe("completed");
    });

    it("a hanging attempt times out (TASK_TIMEOUT) and is retried", async () => {
      executor.script(Script.hang(), Script.succeed());
      // 1000 ms is the smallest timeout a schedule accepts (002 TIMEOUT_MS_RANGE).
      const { runId } = await createDueSoon(1000);

      const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

      expect(run).toMatchObject({ status: "success", attemptCount: 2 });
      const [timedOut, retried] = await worker.attempts(runId);
      expect(timedOut).toMatchObject({ outcome: "timeout", errorCode: "TASK_TIMEOUT" });
      const ranFor = timedOut!.finishedAt!.getTime() - timedOut!.startedAt.getTime();
      expect(ranFor).toBeGreaterThanOrEqual(1000);
      expect(ranFor).toBeLessThan(2500);
      expect(retried).toMatchObject({ attemptNo: 2, outcome: "success" });
    });
  });
});
