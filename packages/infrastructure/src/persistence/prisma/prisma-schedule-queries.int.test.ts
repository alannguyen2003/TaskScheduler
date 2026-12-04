// 002 T030 — PrismaScheduleQueries passes the shared queries contract on PostgreSQL.
import { describeScheduleQueriesContract } from "@sta/application/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { taskRunToRow } from "./task-run.mapper.js";
import { PrismaScheduleQueries } from "./prisma-schedule-queries.js";
import { PrismaScheduleRepository } from "./prisma-schedule-repository.js";
import { startTestDatabase, type TestDatabase } from "./test-database.js";
import { TaskRun } from "@sta/domain";

let db: TestDatabase;
let attemptCounter = 0;

beforeAll(async () => {
  db = await startTestDatabase();
});

afterAll(async () => {
  await db?.stop();
});

describeScheduleQueriesContract({ describe, it, expect }, "PrismaScheduleQueries", {
  make: async () => {
    await db.truncate();
    return {
      queries: new PrismaScheduleQueries(db.prisma),
      repository: new PrismaScheduleRepository(db.prisma),
      seedRun: async (run) => {
        await db.prisma.taskRun.create({ data: taskRunToRow(TaskRun.rehydrate(run)) });
      },
      seedAttempt: async (runId, attempt) => {
        attemptCounter += 1;
        await db.prisma.runAttempt.create({
          data: {
            id: `0193a3f2-0000-7000-9000-${attemptCounter.toString(16).padStart(12, "0")}`,
            runId,
            ...attempt,
          },
        });
      },
      setScheduleStatus: async (id, status) => {
        await db.prisma.schedule.update({ where: { id }, data: { status } });
      },
    };
  },
});
