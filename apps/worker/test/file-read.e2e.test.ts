// 004 T031 — FILE_READ end to end (US1), for each engine (Constitution IV), on real PostgreSQL and
// Redis with the production executor and a real, sandboxed read area.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FILE_STORE } from "@sta/application";
import { InMemoryFileStore } from "@sta/application/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ENGINES,
  startHarnessWorker,
  startWorkerInfra,
  type HarnessWorker,
  type WorkerInfra,
} from "./support/worker-harness.js";

const THREE_LINES = "first line\nsecond line\nthird line";
const LATIN1 = Buffer.from("Café crème\nNoël", "latin1");

/** Somewhere outside every area, for the link-out case. */
const outside = mkdtempSync(join(tmpdir(), "sta-file-read-outside-"));
writeFileSync(join(outside, "secret.txt"), "outside the read area");

/** A directory link: a junction on Windows (no privilege needed), a symlink elsewhere. */
function linkDir(target: string, path: string): boolean {
  try {
    symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch {
    return false;
  }
}

let infra: WorkerInfra;

beforeAll(async () => {
  infra = await startWorkerInfra();
});

afterAll(async () => {
  await infra?.stop();
  rmSync(outside, { recursive: true, force: true });
});

describe.each(ENGINES)("FILE_READ: %s engine", (engine) => {
  describe("with the real read area", () => {
    let worker: HarnessWorker;
    let linked = false;

    beforeAll(async () => {
      await infra.reset();
      worker = await startHarnessWorker(infra, { engine, realExecutors: true });
      await worker.writeFile("files", "reports/daily.txt", THREE_LINES);
      await worker.writeFile("files", "latin1.txt", LATIN1);
      mkdirSync(join(worker.areas!.files, "a-directory"));
      linked = linkDir(outside, join(worker.areas!.files, "escape"));
    });

    afterAll(async () => {
      await worker?.stop();
    });

    const read = (payload: Record<string, unknown>) =>
      worker.create({ type: "FILE_READ", payload, scheduleAt: new Date(Date.now() + 1000) });

    it("a 3-line file → success with its real size, line count, hash and preview", async () => {
      const { runId } = await read({ path: "reports/daily.txt" });

      const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

      expect(run.status).toBe("success");
      expect(run.result).toEqual({
        path: "reports/daily.txt",
        sizeBytes: Buffer.byteLength(THREE_LINES),
        mimeType: "text/plain",
        lineCount: 3,
        sha256: createHash("sha256").update(THREE_LINES).digest("hex"),
        preview: THREE_LINES,
      });
      expect(run.attemptCount).toBe(1);
    });

    it("a missing file → failed after one attempt with FILE_NOT_FOUND", async () => {
      const { runId } = await read({ path: "missing.txt" });

      const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

      expect(run).toMatchObject({
        status: "failed",
        attemptCount: 1,
        lastError: { code: "FILE_NOT_FOUND", message: "File not found: missing.txt", retryable: false },
      });
      expect(await worker.attempts(runId)).toMatchObject([
        { outcome: "failed", errorCode: "FILE_NOT_FOUND" },
      ]);
    });

    it("a directory → failed with FILE_NOT_FOUND", async () => {
      const { runId } = await read({ path: "a-directory" });

      const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

      expect(run).toMatchObject({ status: "failed", attemptCount: 1, lastError: { code: "FILE_NOT_FOUND" } });
    });

    it("a latin1 file read with encoding latin1 → the correct preview", async () => {
      const { runId } = await read({ path: "latin1.txt", encoding: "latin1" });

      const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

      expect(run.status).toBe("success");
      expect(run.result).toMatchObject({
        sizeBytes: LATIN1.length,
        lineCount: 2,
        preview: "Café crème\nNoël",
      });
    });

    it("a link out of the read area → failed after one attempt with FILE_ACCESS_DENIED", async (context) => {
      if (!linked) context.skip();
      const { runId } = await read({ path: "escape/secret.txt" });

      const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

      expect(run).toMatchObject({
        status: "failed",
        attemptCount: 1,
        lastError: { code: "FILE_ACCESS_DENIED", retryable: false },
      });
      expect(JSON.stringify(run.lastError)).not.toContain("outside the read area");
    });
  });

  describe("when a read outlasts its timeout (US1 scenario 7)", () => {
    let worker: HarnessWorker;

    beforeAll(async () => {
      await infra.reset();
      // A read that only ends when aborted stands in for a file too large to read in time:
      // timeoutMs cannot go below 1000 ms, and a real file that slow would be hundreds of MB.
      worker = await startHarnessWorker(infra, {
        engine,
        realExecutors: true,
        overrides: [{ token: FILE_STORE, value: new InMemoryFileStore({}, { blockUntilAbort: true }) }],
      });
    });

    afterAll(async () => {
      await worker?.stop();
    });

    it("→ TASK_TIMEOUT, failed once maxAttempts is used up", async () => {
      const { runId } = await worker.create({
        type: "FILE_READ",
        payload: { path: "large.txt" },
        scheduleAt: new Date(Date.now() + 1000),
        timeoutMs: 1000,
        maxAttempts: 1,
      });

      const run = await worker.waitForRunStatus(runId, ["success", "failed"]);

      expect(run).toMatchObject({ status: "failed", attemptCount: 1, lastError: { code: "TASK_TIMEOUT" } });
      expect(await worker.attempts(runId)).toMatchObject([{ outcome: "timeout", errorCode: "TASK_TIMEOUT" }]);
    });
  });
});
