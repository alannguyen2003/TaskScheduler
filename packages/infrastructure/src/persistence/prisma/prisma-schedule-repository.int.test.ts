// 002 T029 / 003 T032 — PrismaScheduleRepository passes the shared repository contract on PostgreSQL, and
// concurrent inserts with one key leave exactly one schedule (FR-022).
// 003 T067 — execution saves under the partial unique indexes of migration 0002 (I1, I2).
import { ConcurrentModificationError, IdempotencyKeyTakenError } from "@sta/application";
import {
  buildRetryingRun,
  buildRunningRun,
  buildSchedule,
  describeScheduleRepositoryContract,
  nextTestId,
  TEST_EXECUTION_POLICY,
  type SeededExecution,
} from "@sta/application/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TaskRun, type BeginAttemptInput, type Schedule } from "@sta/domain";
import { PrismaScheduleRepository } from "./prisma-schedule-repository.js";
import { attemptFromRow, attemptToRow } from "./run-attempt.mapper.js";
import { taskRunToRow } from "./task-run.mapper.js";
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
      // A concurrent write: bumps the run's version, as the worker would (003 research R3).
      forceRunStatus: async (runId, status) => {
        await db.prisma.taskRun.update({
          where: { id: runId },
          data: { status, nextAttemptAt: null, version: { increment: 1 } },
        });
      },
      runStatus: async (runId) =>
        (await db.prisma.taskRun.findUnique({ where: { id: runId }, select: { status: true } }))?.status,
      seed: async ({ run, attempts }) => {
        await db.prisma.taskRun.create({ data: taskRunToRow(TaskRun.rehydrate(run)) });
        if (attempts.length > 0) await db.prisma.runAttempt.createMany({ data: attempts.map(attemptToRow) });
      },
      attempts: async (runId) =>
        (await db.prisma.runAttempt.findMany({ where: { runId }, orderBy: { attemptNo: "asc" } })).map(
          attemptFromRow,
        ),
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

describe("PrismaScheduleRepository: execution saves under the partial unique indexes (US3)", () => {
  const t = (hhmmss: string) => new Date(`2026-12-04T${hhmmss}Z`);

  /** An every-minute schedule with its pending run at 10:01, stored. */
  async function storedCron() {
    await db.truncate();
    const repository = new PrismaScheduleRepository(db.prisma);
    const { schedule, run } = buildSchedule({
      cron: { expr: "* * * * *", timezone: "UTC" },
      now: t("10:00:30"),
      firstDueAt: t("10:01:00"),
    });
    await repository.insert(schedule, run);
    return { repository, scheduleId: schedule.id, pendingRunId: run.id };
  }

  async function seed(execution: SeededExecution): Promise<void> {
    await db.prisma.taskRun.create({ data: taskRunToRow(TaskRun.rehydrate(execution.run)) });
    await db.prisma.runAttempt.createMany({ data: execution.attempts.map(attemptToRow) });
  }

  const begin = (
    overrides: Partial<BeginAttemptInput> & Pick<BeginAttemptInput, "runId">,
  ): BeginAttemptInput => ({
    attempt: 1,
    deliveryDueAt: t("10:01:00"),
    now: t("10:01:00.050"),
    policy: TEST_EXECUTION_POLICY,
    next: { at: t("10:02:00"), runId: nextTestId() },
    attemptId: nextTestId(),
    correlationId: "corr-int",
    random: 0.5,
    ...overrides,
  });

  async function load(repository: PrismaScheduleRepository, runId: string): Promise<Schedule> {
    const schedule = await repository.findByRunId(runId);
    if (!schedule) throw new Error("schedule not found");
    return schedule;
  }

  const statuses = async (scheduleId: string) =>
    (await db.prisma.taskRun.findMany({ where: { scheduleId }, orderBy: { scheduledAt: "asc" } })).map(
      (run) => [run.scheduledAt.toISOString().slice(11, 19), run.status],
    );

  it("saves a claim and the next occurrence it materialises in one transaction", async () => {
    const { repository, scheduleId, pendingRunId } = await storedCron();
    const schedule = await load(repository, pendingRunId);
    const expected = schedule.version;

    const decision = schedule.beginAttempt(begin({ runId: pendingRunId }));
    expect(decision.kind).toBe("claimed");
    const result = await repository.save(schedule, decision.change, expected);

    expect(result.skippedRunIds).toEqual([]);
    expect(await statuses(scheduleId)).toEqual([
      ["10:01:00", "running"],
      ["10:02:00", "pending"],
    ]);
    expect(await db.prisma.runAttempt.count({ where: { runId: pendingRunId } })).toBe(1);
  });

  it("saves an overlap skip (cancel) and the next occurrence in one transaction", async () => {
    const { repository, scheduleId, pendingRunId } = await storedCron();
    await seed(buildRunningRun(scheduleId, { scheduledAt: t("10:00:00"), currentAt: t("10:00:00") }));
    const schedule = await load(repository, pendingRunId);
    const expected = schedule.version;

    const decision = schedule.beginAttempt(begin({ runId: pendingRunId }));
    expect(decision).toMatchObject({ kind: "cancelled", reason: "OVERLAP_SKIPPED" });
    await repository.save(schedule, decision.change, expected);

    expect(await statuses(scheduleId)).toEqual([
      ["10:00:00", "running"],
      ["10:01:00", "cancelled"],
      ["10:02:00", "pending"],
    ]);
  });

  it("lets only one of two concurrent claims of different runs commit: never two running runs", async () => {
    const { repository, scheduleId, pendingRunId } = await storedCron();
    const retrying = buildRetryingRun(scheduleId, { scheduledAt: t("10:00:00"), currentAt: t("10:01:00") });
    await seed(retrying);
    const [forRetry, forPending] = await Promise.all([
      load(repository, retrying.run.id),
      load(repository, pendingRunId),
    ]);
    const expected = forRetry.version;

    const retryClaim = forRetry.beginAttempt(
      begin({ runId: retrying.run.id, attempt: 2, deliveryDueAt: t("10:01:00") }),
    );
    const firstClaim = forPending.beginAttempt(begin({ runId: pendingRunId }));
    expect([retryClaim.kind, firstClaim.kind]).toEqual(["claimed", "claimed"]);

    const results = await Promise.allSettled([
      repository.save(forRetry, retryClaim.change, expected),
      repository.save(forPending, firstClaim.change, expected),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const [rejected] = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason as unknown] : [],
    );
    expect(rejected).toBeInstanceOf(ConcurrentModificationError);
    expect(await db.prisma.taskRun.count({ where: { scheduleId, status: "running" } })).toBe(1);
  });
});
