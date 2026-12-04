// 002 T029 — PrismaScheduleRepository passes the shared repository contract on PostgreSQL, and
// concurrent inserts with one key leave exactly one schedule (FR-022).
import { IdempotencyKeyTakenError } from "@sta/application";
import { buildSchedule, describeScheduleRepositoryContract } from "@sta/application/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaScheduleRepository } from "./prisma-schedule-repository.js";
import { startTestDatabase, type TestDatabase } from "./test-database.js";

let db: TestDatabase;

beforeAll(async () => {
  db = await startTestDatabase();
});

afterAll(async () => {
  await db?.stop();
});

describeScheduleRepositoryContract({ describe, it, expect }, "PrismaScheduleRepository", {
  make: async () => {
    await db.truncate();
    return {
      repository: new PrismaScheduleRepository(db.prisma),
      forceRunStatus: async (runId, status) => {
        await db.prisma.taskRun.update({ where: { id: runId }, data: { status, nextAttemptAt: null } });
      },
      runStatus: async (runId) =>
        (await db.prisma.taskRun.findUnique({ where: { id: runId }, select: { status: true } }))?.status,
    };
  },
});

describe("PrismaScheduleRepository under concurrency", () => {
  it("lets exactly one of 20 concurrent inserts with the same key win", async () => {
    await db.truncate();
    const repository = new PrismaScheduleRepository(db.prisma);
    const contenders = Array.from({ length: 20 }, () => buildSchedule({ key: "race-key" }));

    const results = await Promise.allSettled(
      contenders.map(({ schedule, run }) => repository.insert(schedule, run)),
    );

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejections = results.flatMap((result): unknown[] =>
      result.status === "rejected" ? [result.reason as unknown] : [],
    );
    expect(rejections).toHaveLength(19);
    for (const reason of rejections) expect(reason).toBeInstanceOf(IdempotencyKeyTakenError);
    expect(await db.prisma.schedule.count()).toBe(1);
    expect(await db.prisma.taskRun.count()).toBe(1);
  });
});
