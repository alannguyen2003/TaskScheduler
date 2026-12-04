// 002 T056 — US3 end to end: list, detail and runs on PostgreSQL (FR-024–FR-029, SC-006).
import { CLOCK, SCHEDULER } from "@sta/application";
import { FakeClock, RecordingScheduler } from "@sta/application/testing";
import {
  ErrorEnvelopeSchema,
  RunViewPageSchema,
  ScheduleDetailSchema,
  ScheduleSummaryPageSchema,
  ScheduleSummarySchema,
} from "@sta/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

const START = Date.parse("2026-12-04T00:00:00.000Z");
const email = { to: ["ops@example.test"], subject: "s", body: "b" };

let db: E2eDatabase;
let testApp: TestApp;
const clock = new FakeClock(new Date(START));

/** id → what was created, in creation order (oldest first). */
const created: { id: string; type: string; source: string | null; due: string }[] = [];

const list = (query: Record<string, string | number> = {}) => testApp.http.get("/api/schedules").query(query);

function expectError(res: { status: number; body: unknown }, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(ErrorEnvelopeSchema.parse(res.body).error.code).toBe(code);
}

beforeAll(async () => {
  db = await startE2eDatabase();
  testApp = await createTestApp({
    config: { databaseUrl: db.databaseUrl },
    overrides: [
      { provide: SCHEDULER, useValue: new RecordingScheduler() },
      { provide: CLOCK, useValue: clock },
    ],
  });

  // 45 schedules, one minute apart: every 3rd an EMAIL pushed by erp, every 3rd+1 an EMAIL pushed
  // by crm, the rest FILE_READ created directly. Each one-off is due (45 - i) days later, so the
  // newest is due soonest.
  for (let i = 0; i < 45; i += 1) {
    clock.set(new Date(START + i * 60_000));
    const due = new Date(START + (46 - i) * 86_400_000).toISOString();
    const source = i % 3 === 0 ? "erp" : i % 3 === 1 ? "crm" : null;
    const res =
      source === null
        ? await testApp.http
            .post("/api/schedules")
            .send({ type: "FILE_READ", payload: { path: `r/${i}.csv` }, scheduleAt: due })
        : await testApp.http
            .post("/api/schedules/push")
            .send({ idempotencyKey: `k-${i}`, source, type: "EMAIL", payload: email, scheduleAt: due });
    expect([201, 202]).toContain(res.status);
    created.push({ id: (res.body as { id: string }).id, type: source ? "EMAIL" : "FILE_READ", source, due });
  }

  // Pause the first 6 schedules (3 erp/crm emails + … ) directly, as US4 would.
  for (const { id } of created.slice(0, 6)) {
    await db.prisma.schedule.update({ where: { id }, data: { status: "paused", version: 1 } });
  }
  // Give schedule #10 a failed past run with two attempts.
  const target = created[10];
  if (!target) throw new Error("seed failed");
  await db.prisma.taskRun.create({
    data: {
      id: "0193a3f2-0000-7000-8000-0000000fa110",
      scheduleId: target.id,
      scheduledAt: new Date("2026-12-01T00:00:00.000Z"),
      status: "failed",
      attemptCount: 2,
      lastError: { code: "E_IO", message: "disk", retryable: false },
      version: 3,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:05:00.000Z"),
    },
  });
  for (const attemptNo of [2, 1]) {
    await db.prisma.runAttempt.create({
      data: {
        id: `0193a3f2-0000-7000-8000-0000000a770${attemptNo}`,
        runId: "0193a3f2-0000-7000-8000-0000000fa110",
        attemptNo,
        correlationId: `corr-${attemptNo}`,
        dueAt: new Date("2026-12-01T00:00:00.000Z"),
        startedAt: new Date("2026-12-01T00:00:01.000Z"),
        finishedAt: new Date(`2026-12-01T00:0${attemptNo}:00.000Z`),
        lagMs: 1000,
        outcome: "failed",
        errorCode: "E_IO",
      },
    });
  }
});

afterAll(async () => {
  await testApp?.close();
  await db?.stop();
});

const newestFirst = () => [...created].reverse().map((c) => c.id);

describe("GET /api/schedules (US3)", () => {
  it("AS1: page 2 of 20 holds items 21–40 of the newest-first order, with total 45", async () => {
    const res = await list({ page: 2, pageSize: 20 });

    expect(res.status).toBe(200);
    const page = ScheduleSummaryPageSchema.parse(res.body);
    expect(page).toMatchObject({ page: 2, pageSize: 20, total: 45 });
    expect(page.items.map((item) => item.id)).toEqual(newestFirst().slice(20, 40));
  });

  it("AS2: combines type and status filters, and the total counts only those", async () => {
    const page = ScheduleSummaryPageSchema.parse((await list({ type: "EMAIL", status: "paused" })).body);
    const expected = created.slice(0, 6).filter((c) => c.type === "EMAIL");

    expect(page.total).toBe(expected.length);
    expect(page.items.every((item) => item.type === "EMAIL" && item.status === "paused")).toBe(true);
  });

  it("AS3: filters by source", async () => {
    const page = ScheduleSummaryPageSchema.parse((await list({ source: "erp", pageSize: 100 })).body);

    expect(page.total).toBe(15);
    expect(page.items.every((item) => item.source === "erp")).toBe(true);
  });

  it("filters by the status of the last run", async () => {
    const page = ScheduleSummaryPageSchema.parse((await list({ lastRunStatus: "failed" })).body);

    expect(page.items.map((item) => item.id)).toEqual([created[10]?.id]);
    expect(page.items[0]?.lastRun).toMatchObject({
      status: "failed",
      finishedAt: "2026-12-01T00:02:00.000Z",
    });
  });

  it("AS4: sorts by next run time, soonest first, with schedules without one last", async () => {
    const page = ScheduleSummaryPageSchema.parse((await list({ sort: "nextRunAt", pageSize: 100 })).body);
    const ids = page.items.map((item) => item.id);

    expect(ids.slice(0, 39)).toEqual(newestFirst().slice(0, 39));
    expect(new Set(ids.slice(39))).toEqual(new Set(created.slice(0, 6).map((c) => c.id)));
    expect(page.items.slice(39).every((item) => item.nextRunAt === null)).toBe(true);
  });

  it("AS5: list items carry the summary without the payload", async () => {
    const [item] = ScheduleSummaryPageSchema.parse((await list({ pageSize: 1 })).body).items;

    expect(item).not.toHaveProperty("payload");
    expect(Object.keys(item ?? {}).sort()).toEqual(Object.keys(ScheduleSummarySchema.shape).sort());
  });

  it("answers a page past the end with no items and the right total", async () => {
    const page = ScheduleSummaryPageSchema.parse((await list({ page: 999 })).body);

    expect(page).toMatchObject({ items: [], total: 45 });
  });

  it("AS9: refuses invalid filters, paging values and unknown parameters", async () => {
    for (const query of [
      { status: "sleeping" },
      { pageSize: 101 },
      { page: 0 },
      { sort: "name" },
      { limit: 5 },
    ]) {
      expectError(await list(query), 400, "VALIDATION_ERROR");
    }
  });

  it("SC-006: a schedule confirmed as created is listed on the very next query", async () => {
    clock.set(new Date(START + 3_600_000));
    const res = await testApp.http
      .post("/api/schedules")
      .send({ type: "EMAIL", payload: email, scheduleAt: "2027-06-01T00:00:00.000Z" });
    const [newest] = ScheduleSummaryPageSchema.parse((await list({ pageSize: 1 })).body).items;

    expect(newest?.id).toBe((res.body as { id: string }).id);
    const newestId = (res.body as { id: string }).id;
    await db.prisma.taskRun.deleteMany({ where: { scheduleId: newestId } });
    await db.prisma.schedule.delete({ where: { id: newestId } });
  });
});

describe("GET /api/schedules/:id (US3)", () => {
  it("AS6: shows the summary, the full payload and the latest runs", async () => {
    const target = created[10];
    const res = await testApp.http.get(`/api/schedules/${target?.id}`);

    expect(res.status).toBe(200);
    const detail = ScheduleDetailSchema.parse(res.body);
    expect(detail.payload).toEqual({ ...email, cc: [], bcc: [], isHtml: false });
    expect(detail.latestRuns.map((run) => run.status)).toEqual(["pending", "failed"]);
    expect(detail.nextRunAt).toBe(target?.due);
  });

  it("AS8: answers SCHEDULE_NOT_FOUND for an unknown id and VALIDATION_ERROR for a malformed one", async () => {
    expectError(
      await testApp.http.get("/api/schedules/0193a3f2-0000-7000-8000-000000000000"),
      404,
      "SCHEDULE_NOT_FOUND",
    );
    expectError(await testApp.http.get("/api/schedules/abc"), 400, "VALIDATION_ERROR");
  });
});

describe("GET /api/schedules/:id/runs (US3)", () => {
  it("AS7: pages runs newest planned time first, each with its attempts in order", async () => {
    const res = await testApp.http.get(`/api/schedules/${created[10]?.id}/runs`).query({ pageSize: 20 });

    expect(res.status).toBe(200);
    const page = RunViewPageSchema.parse(res.body);
    expect(page.total).toBe(2);
    expect(page.items.map((run) => run.status)).toEqual(["pending", "failed"]);
    expect(page.items[0]?.attempts).toEqual([]);
    expect(page.items[1]?.attempts.map((attempt) => attempt.attemptNo)).toEqual([1, 2]);
    expect(page.items[1]?.lastError).toEqual({ code: "E_IO", message: "disk", retryable: false });
  });

  it("AS8: answers 404 for an unknown schedule and 400 for a malformed id or page size", async () => {
    expectError(
      await testApp.http.get("/api/schedules/0193a3f2-0000-7000-8000-000000000000/runs"),
      404,
      "SCHEDULE_NOT_FOUND",
    );
    expectError(await testApp.http.get("/api/schedules/abc/runs"), 400, "VALIDATION_ERROR");
    expectError(
      await testApp.http.get(`/api/schedules/${created[0]?.id}/runs?pageSize=101`),
      400,
      "VALIDATION_ERROR",
    );
  });
});
