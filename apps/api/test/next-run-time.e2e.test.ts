// 003 T068 — FR-043: a schedule's "next run time" is the earliest due time among its pending and
// retrying runs, in the detail and in the list sort, and null while it is paused. The 002 query is
// unchanged; this proves it holds with two open runs, which only execution (003) creates.
import { CLOCK, SCHEDULER } from "@sta/application";
import { FakeClock, RecordingScheduler } from "@sta/application/testing";
import { ScheduleDetailSchema, ScheduleSummaryPageSchema } from "@sta/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

const t = (hhmm: string) => new Date(`2026-12-04T${hhmm}:00.000Z`);

let db: E2eDatabase;
let testApp: TestApp;
const clock = new FakeClock(t("10:05"));

async function createHourly(minute: number): Promise<{ id: string; pendingAt: Date }> {
  const res = await testApp.http.post("/api/schedules").send({
    type: "FILE_READ",
    payload: { path: "a.csv" },
    cronExpr: `${minute} * * * *`,
    timezone: "UTC",
  });
  expect(res.status).toBe(201);
  const id = (res.body as { id: string }).id;
  const pending = await db.prisma.taskRun.findFirstOrThrow({ where: { scheduleId: id } });
  return { id, pendingAt: pending.scheduledAt };
}

/** A run that failed once and is waiting for its retry at `retryAt`, as the worker leaves it. */
async function seedRetrying(scheduleId: string, scheduledAt: Date, retryAt: Date): Promise<void> {
  await db.prisma.taskRun.create({
    data: {
      id: crypto.randomUUID(),
      scheduleId,
      scheduledAt,
      nextAttemptAt: retryAt,
      status: "retrying",
      attemptCount: 1,
      lastError: { code: "E_IO", message: "disk", retryable: true },
      version: 2,
      createdAt: scheduledAt,
      updatedAt: scheduledAt,
    },
  });
}

const detail = async (id: string) =>
  ScheduleDetailSchema.parse((await testApp.http.get(`/api/schedules/${id}`)).body);

beforeAll(async () => {
  db = await startE2eDatabase();
  testApp = await createTestApp({
    config: { databaseUrl: db.databaseUrl },
    overrides: [
      { provide: SCHEDULER, useValue: new RecordingScheduler() },
      { provide: CLOCK, useValue: clock },
    ],
  });
});

afterAll(async () => {
  await testApp?.close();
  await db?.stop();
});

describe("next run time with a pending and a retrying run (FR-043)", () => {
  let retryFirst: string;
  let pendingFirst: string;
  let between: string;

  beforeAll(async () => {
    // Pending at 11:00, retry at 10:30 → 10:30.
    const a = await createHourly(0);
    expect(a.pendingAt).toEqual(t("11:00"));
    await seedRetrying(a.id, t("10:00"), t("10:30"));
    retryFirst = a.id;
    // Pending at 10:20, retry at 12:00 → 10:20.
    const b = await createHourly(20);
    expect(b.pendingAt).toEqual(t("10:20"));
    await seedRetrying(b.id, t("09:20"), t("12:00"));
    pendingFirst = b.id;
    // Only a pending run, at 10:45.
    between = (await createHourly(45)).id;
  });

  it("shows the earlier of the two due times in the detail", async () => {
    expect((await detail(retryFirst)).nextRunAt).toBe(t("10:30").toISOString());
    expect((await detail(pendingFirst)).nextRunAt).toBe(t("10:20").toISOString());
  });

  it("sorts the list by that earliest due time", async () => {
    const res = await testApp.http.get("/api/schedules").query({ sort: "nextRunAt", pageSize: 100 });
    const page = ScheduleSummaryPageSchema.parse(res.body);

    expect(page.items.map((item) => item.id)).toEqual([pendingFirst, retryFirst, between]);
  });

  it("shows null while the schedule is paused", async () => {
    expect((await testApp.http.patch(`/api/schedules/${retryFirst}/pause`)).status).toBe(200);

    expect((await detail(retryFirst)).nextRunAt).toBeNull();
  });
});
