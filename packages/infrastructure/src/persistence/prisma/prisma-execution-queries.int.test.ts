// 003 T078 — PrismaExecutionQueries passes the shared ExecutionQueries contract on PostgreSQL.
import { describeExecutionQueriesContract } from "@sta/application/testing";
import { TaskRun } from "@sta/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaExecutionQueries } from "./prisma-execution-queries.js";
import { attemptToRow } from "./run-attempt.mapper.js";
import { scheduleToRow } from "./schedule.mapper.js";
import { taskRunToRow } from "./task-run.mapper.js";
import { startTestDatabase, type TestDatabase } from "./test-database.js";

let db: TestDatabase;

beforeAll(async () => {
  db = await startTestDatabase();
});

afterAll(async () => {
  await db?.stop();
});

describeExecutionQueriesContract({ describe, it, expect }, "PrismaExecutionQueries", {
  make: async () => {
    await db.truncate();
    return {
      queries: new PrismaExecutionQueries(db.prisma),
      addSchedule: async (schedule) => {
        await db.prisma.schedule.create({ data: scheduleToRow(schedule) });
      },
      addRun: async ({ run, attempts }) => {
        await db.prisma.taskRun.create({ data: taskRunToRow(TaskRun.rehydrate(run)) });
        if (attempts.length > 0) await db.prisma.runAttempt.createMany({ data: attempts.map(attemptToRow) });
      },
    };
  },
});
