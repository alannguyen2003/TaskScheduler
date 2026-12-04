// 002 T028 — row ↔ entity mappers. Prisma types never leave infrastructure (Constitution I).
import { buildSchedule } from "@sta/application/testing";
import { TaskRun } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { Prisma, type Schedule as ScheduleRow, type TaskRun as TaskRunRow } from "./generated/client.js";
import { scheduleFromRow, scheduleToRow } from "./schedule.mapper.js";
import { taskRunChanges, taskRunFromRow, taskRunToRow } from "./task-run.mapper.js";

/** What PostgreSQL gives back for an inserted row: SQL NULL instead of the DbNull sentinel. */
function stored<T extends object>(data: T): T {
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, value === Prisma.DbNull ? null : value]),
  ) as T;
}

describe("schedule mapper", () => {
  it("round-trips a keyed one-off schedule from a push", () => {
    const { schedule, run } = buildSchedule({ key: "erp-1", source: "erp", fingerprint: "a".repeat(64) });
    const row = stored(scheduleToRow(schedule)) as ScheduleRow;

    expect(row.scheduleAt).toBeInstanceOf(Date);
    expect(row).toMatchObject({ cronExpr: null, timezone: null });
    const back = scheduleFromRow(row, [run]);
    expect(back.snapshot()).toEqual(schedule.snapshot());
    expect(back.openRuns.map((r) => r.id)).toEqual([run.id]);
  });

  it("round-trips an unkeyed cron schedule", () => {
    const { schedule } = buildSchedule({ cron: { expr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh" } });
    const row = stored(scheduleToRow(schedule)) as ScheduleRow;

    expect(row).toMatchObject({
      scheduleAt: null,
      cronExpr: "0 8 * * 1-5",
      timezone: "Asia/Ho_Chi_Minh",
      idempotencyKey: null,
      requestFingerprint: null,
      source: null,
    });
    expect(scheduleFromRow(row, []).snapshot()).toEqual(schedule.snapshot());
  });
});

describe("task-run mapper", () => {
  it("round-trips a pending run and writes SQL NULL for empty JSON columns", () => {
    const { run } = buildSchedule();
    const data = taskRunToRow(run);

    expect(data.result).toBe(Prisma.DbNull);
    expect(data.lastError).toBe(Prisma.DbNull);
    expect(taskRunFromRow(stored(data) as TaskRunRow).snapshot()).toEqual(run.snapshot());
  });

  it("keeps stored results, errors and cancel reasons", () => {
    const { run } = buildSchedule();
    const failed = TaskRun.rehydrate({
      ...run.snapshot(),
      status: "failed",
      nextAttemptAt: null,
      result: { rows: 3 },
      lastError: { code: "E_IO", message: "disk", retryable: false },
    });

    expect(taskRunFromRow(stored(taskRunToRow(failed)) as TaskRunRow).snapshot()).toEqual(failed.snapshot());
  });

  it("only changes mutable columns on update", () => {
    const { run } = buildSchedule();
    run.cancel("USER_CANCELLED", new Date("2026-12-04T11:00:00.000Z"));

    expect(Object.keys(taskRunChanges(run)).sort()).toEqual(
      [
        "attemptCount",
        "cancelReason",
        "lastError",
        "nextAttemptAt",
        "result",
        "status",
        "updatedAt",
        "version",
      ].sort(),
    );
    expect(taskRunChanges(run)).toMatchObject({
      status: "cancelled",
      cancelReason: "USER_CANCELLED",
      version: 1,
    });
  });
});
