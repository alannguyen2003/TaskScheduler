// 004 T064 — PrismaImportedRecordRepository passes the shared contract on PostgreSQL (R1–R5), and
// the research R8 details: large batches, rollback, the advisory lock and the transaction timeout.
import { randomUUID } from "node:crypto";
import type { ImportedRow } from "@sta/application";
import { describeImportedRecordRepositoryContract } from "@sta/application/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaImportedRecordRepository } from "./prisma-imported-record-repository.js";
import { startTestDatabase, type TestDatabase } from "./test-database.js";

let db: TestDatabase;

beforeAll(async () => {
  db = await startTestDatabase();
});

afterAll(async () => {
  await db?.stop();
});

/** A schedule and one run, so rows can reference `task_runs` (the FK is ON DELETE RESTRICT). */
async function newRun(): Promise<string> {
  const scheduleId = randomUUID();
  const runId = randomUUID();
  await db.prisma.$executeRawUnsafe(
    `INSERT INTO schedules (id, type, payload, schedule_at, status, max_attempts, timeout_ms, origin_correlation_id, version, created_at, updated_at)
     VALUES ('${scheduleId}', 'FILE_IMPORT', '{}', '2026-12-05T01:00:00Z', 'active', 3, 60000, 'corr', 0, now(), now())`,
  );
  await db.prisma.$executeRawUnsafe(
    `INSERT INTO task_runs (id, schedule_id, scheduled_at, next_attempt_at, status, attempt_count, version, created_at, updated_at)
     VALUES ('${runId}', '${scheduleId}', '2026-12-05T01:00:00Z', NULL, 'running', 1, 0, now(), now())`,
  );
  return runId;
}

describeImportedRecordRepositoryContract({ describe, it, expect }, "PrismaImportedRecordRepository", {
  make: () => new PrismaImportedRecordRepository(db.prisma),
  newRun,
});

function rows(sourceFile: string, count: number): ImportedRow[] {
  return Array.from({ length: count }, (_, index) => ({
    sourceFile,
    rowNumber: index + 1,
    dataset: "orders",
    data: { id: String(index + 1), name: `customer ${index + 1}` },
  }));
}

const signal = () => new AbortController().signal;

describe("PrismaImportedRecordRepository (research R8)", () => {
  it("stores 5 000 rows in one call, in chunks, in order", async () => {
    const repository = new PrismaImportedRecordRepository(db.prisma);
    const runId = await newRun();

    expect(
      await repository.replaceForAttempt({ runId, attempt: 1, rows: rows("big.csv", 5000) }, signal()),
    ).toBe("stored");

    const stored = await repository.findByRun(runId);
    expect(stored).toHaveLength(5000);
    expect(stored[0]).toMatchObject({ rowNumber: 1, attempt: 1 });
    expect(stored[4999]).toMatchObject({ rowNumber: 5000, attempt: 1 });
  });

  it("a lower attempt after a higher one is superseded and leaves the rows untouched", async () => {
    const repository = new PrismaImportedRecordRepository(db.prisma);
    const runId = await newRun();
    await repository.replaceForAttempt({ runId, attempt: 2, rows: rows("second.csv", 3) }, signal());

    expect(
      await repository.replaceForAttempt({ runId, attempt: 1, rows: rows("first.csv", 9) }, signal()),
    ).toBe("superseded");

    const stored = await repository.findByRun(runId);
    expect(stored.map((row) => [row.sourceFile, row.attempt])).toEqual([
      ["second.csv", 2],
      ["second.csv", 2],
      ["second.csv", 2],
    ]);
  });

  it("an abort during a large insert rolls back: the previous rows stay intact", async () => {
    const repository = new PrismaImportedRecordRepository(db.prisma);
    const runId = await newRun();
    await repository.replaceForAttempt({ runId, attempt: 1, rows: rows("kept.csv", 4) }, signal());
    const controller = new AbortController();
    const reason = new Error("attempt timed out");

    const writing = repository.replaceForAttempt(
      { runId, attempt: 2, rows: rows("big.csv", 5000) },
      controller.signal,
    );
    setTimeout(() => controller.abort(reason), 20);

    await expect(writing).rejects.toBe(reason);
    const stored = await repository.findByRun(runId);
    expect(stored).toHaveLength(4);
    expect(new Set(stored.map((row) => `${row.sourceFile}/${row.attempt}`))).toEqual(new Set(["kept.csv/1"]));
  });

  it("a transaction longer than 5 s (waiting on the run's lock) does not hit Prisma's default timeout", async () => {
    const repository = new PrismaImportedRecordRepository(db.prisma);
    const runId = await newRun();
    const blocker = new pg.Client({ connectionString: db.databaseUrl });
    await blocker.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 4))", [runId]);
      const writing = repository.replaceForAttempt(
        { runId, attempt: 1, rows: rows("slow.csv", 2) },
        signal(),
      );

      await new Promise((resolve) => setTimeout(resolve, 6000));
      await blocker.query("COMMIT");

      expect(await writing).toBe("stored");
      expect(await repository.findByRun(runId)).toHaveLength(2);
    } finally {
      await blocker.end();
    }
  }, 20_000);
});
