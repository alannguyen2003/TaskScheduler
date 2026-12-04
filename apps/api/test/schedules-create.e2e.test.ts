// 002 T039 — US1 end to end: POST /api/schedules on the real module with the Prisma adapters and a
// throwaway PostgreSQL. The scheduler and clock are overridden to observe hand-offs and control "now".
import { CLOCK, SCHEDULER } from "@sta/application";
import { FakeClock, RecordingScheduler } from "@sta/application/testing";
import { ErrorEnvelopeSchema, ScheduleSummarySchema } from "@sta/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

const NOW = "2026-12-04T10:00:00.000Z";
const IN_ONE_HOUR = "2026-12-04T11:00:00.000Z";
const email = { to: ["ops@example.test"], subject: "Quarterly report", body: "confidential-body-text" };

let db: E2eDatabase;
let testApp: TestApp;
const scheduler = new RecordingScheduler();
const clock = new FakeClock(NOW);
let correlation = 0;

function post(body: unknown, headers: Record<string, string> = {}) {
  correlation += 1;
  const correlationId = `e2e-create-${correlation}`;
  const req = testApp.http.post("/api/schedules").set("X-Correlation-Id", correlationId);
  for (const [name, value] of Object.entries(headers)) void req.set(name, value);
  return req.send(body as object).then((res) => ({ res, correlationId }));
}

function expectError(res: { status: number; body: unknown }, status: number, code: string) {
  expect(res.status).toBe(status);
  const envelope = ErrorEnvelopeSchema.parse(res.body);
  expect(envelope.error.code).toBe(code);
  return envelope.error;
}

const counts = async () => ({
  schedules: await db.prisma.schedule.count(),
  runs: await db.prisma.taskRun.count(),
});

beforeAll(async () => {
  db = await startE2eDatabase();
  testApp = await createTestApp({
    config: { databaseUrl: db.databaseUrl },
    overrides: [
      { provide: SCHEDULER, useValue: scheduler },
      { provide: CLOCK, useValue: clock },
    ],
  });
});

afterAll(async () => {
  await testApp?.close();
  await db?.stop();
});

beforeEach(async () => {
  await db.truncateSchedules();
  scheduler.calls.length = 0;
  scheduler.failNext(0);
  clock.set(NOW);
});

describe("POST /api/schedules — success (US1)", () => {
  it("AS1: stores an active one-off schedule with one pending run and hands it off once", async () => {
    const { res, correlationId } = await post({ type: "EMAIL", payload: email, scheduleAt: IN_ONE_HOUR });

    expect(res.status).toBe(201);
    expect(res.headers["idempotent-replayed"]).toBe("false");
    const body = ScheduleSummarySchema.parse(res.body);
    expect(body).toMatchObject({
      type: "EMAIL",
      status: "active",
      timing: { kind: "once", scheduleAt: IN_ONE_HOUR },
      nextRunAt: IN_ONE_HOUR,
      maxAttempts: 3,
      timeoutMs: 15_000,
      source: null,
      idempotencyKey: null,
      lastRun: null,
      createdAt: NOW,
    });

    const runs = await db.prisma.taskRun.findMany({ where: { scheduleId: body.id } });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "pending", attemptCount: 0 });
    expect(runs[0]?.scheduledAt.toISOString()).toBe(IN_ONE_HOUR);
    expect(scheduler.scheduled).toEqual([
      { runId: runs[0]?.id, attempt: 1, dueAt: new Date(IN_ONE_HOUR), correlationId },
    ]);
    const stored = await db.prisma.schedule.findUnique({ where: { id: body.id } });
    expect(stored?.originCorrelationId).toBe(correlationId);
  });

  it("AS1/FR-038: logs creation and hand-off with one correlation id and never the payload", async () => {
    const { res, correlationId } = await post({ type: "EMAIL", payload: email, scheduleAt: IN_ONE_HOUR });
    const mine = testApp.logs().filter((record) => record.correlationId === correlationId);

    const created = mine.find((record) => record.event === "schedule.created");
    expect(created).toMatchObject({ scheduleId: (res.body as { id: string }).id, attempt: 1, engine: "db" });
    expect(mine.some((record) => record.event === "schedule.handed_off")).toBe(true);
    const everything = JSON.stringify(testApp.logs());
    expect(everything).not.toContain("confidential-body-text");
    expect(everything).not.toContain("ops@example.test");
  });

  it("AS2/AS3: a weekday 08:00 cron created on a Saturday first runs Monday 01:00Z in the default timezone", async () => {
    clock.set("2026-12-05T10:00:00.000Z");
    const { res } = await post({
      type: "FILE_READ",
      payload: { path: "reports/a.csv" },
      cronExpr: "0 8 * * 1-5",
    });

    expect(res.status).toBe(201);
    const body = ScheduleSummarySchema.parse(res.body);
    expect(body.timing).toEqual({ kind: "cron", cronExpr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh" });
    expect(body.nextRunAt).toBe("2026-12-07T01:00:00.000Z");
    expect(body.timeoutMs).toBe(10_000);
    expect(await counts()).toEqual({ schedules: 1, runs: 1 });
  });

  it("accepts a one-off time with an offset and returns it in UTC", async () => {
    const { res } = await post({ type: "EMAIL", payload: email, scheduleAt: "2026-12-04T18:00:00+07:00" });

    expect(res.status).toBe(201);
    expect(ScheduleSummarySchema.parse(res.body).nextRunAt).toBe(IN_ONE_HOUR);
  });
});

describe("POST /api/schedules — refusals store nothing (US1)", () => {
  it("AS4: a one-off time that is now or past is SCHEDULE_IN_PAST", async () => {
    for (const scheduleAt of [NOW, "2026-12-01T00:00:00Z"]) {
      const { res } = await post({ type: "EMAIL", payload: email, scheduleAt });
      expect(expectError(res, 400, "SCHEDULE_IN_PAST").details).toEqual([
        { path: "scheduleAt", message: `must be after ${NOW}` },
      ]);
    }
    expect(await counts()).toEqual({ schedules: 0, runs: 0 });
  });

  it("AS5: both timings, or neither, is VALIDATION_ERROR", async () => {
    const both = await post({
      type: "EMAIL",
      payload: email,
      scheduleAt: IN_ONE_HOUR,
      cronExpr: "0 8 * * *",
    });
    const neither = await post({ type: "EMAIL", payload: email });

    expectError(both.res, 400, "VALIDATION_ERROR");
    expectError(neither.res, 400, "VALIDATION_ERROR");
  });

  it("AS6: an unparseable or never-firing cron is INVALID_CRON_EXPRESSION", async () => {
    const never = await post({ type: "EMAIL", payload: email, cronExpr: "0 0 30 2 *" });
    const broken = await post({ type: "EMAIL", payload: email, cronExpr: "61 * * * *" });

    expect(expectError(never.res, 400, "INVALID_CRON_EXPRESSION").details).toEqual([
      { path: "cronExpr", message: "no future occurrence" },
    ]);
    expectError(broken.res, 400, "INVALID_CRON_EXPRESSION");
  });

  it("an unknown timezone is VALIDATION_ERROR", async () => {
    const { res } = await post({
      type: "EMAIL",
      payload: email,
      cronExpr: "0 8 * * *",
      timezone: "Mars/Olympus",
    });
    expect(expectError(res, 400, "VALIDATION_ERROR").details).toEqual([
      { path: "timezone", message: "must be an IANA timezone name" },
    ]);
  });

  it("AS7: an unknown task type is UNSUPPORTED_TASK_TYPE", async () => {
    const { res } = await post({ type: "SMS", payload: { text: "hi" }, scheduleAt: IN_ONE_HOUR });
    expect(expectError(res, 400, "UNSUPPORTED_TASK_TYPE").details).toEqual([
      { path: "type", message: "SMS" },
    ]);
  });

  it("AS8: lists every violation with its field path", async () => {
    const { res } = await post({
      type: "EMAIL",
      payload: { to: ["nope"], subject: "", body: "x", priority: 1 },
      scheduleAt: IN_ONE_HOUR,
    });
    const error = expectError(res, 400, "VALIDATION_ERROR");
    expect(error.details?.map((detail) => detail.path)).toEqual([
      "payload.to[0]",
      "payload.subject",
      "payload",
    ]);
  });

  it("AS9: an absolute or climbing file path is VALIDATION_ERROR", async () => {
    for (const path of ["../../etc/passwd", "/etc/passwd"]) {
      const { res } = await post({ type: "FILE_READ", payload: { path }, scheduleAt: IN_ONE_HOUR });
      expect(expectError(res, 400, "VALIDATION_ERROR").details?.[0]?.path).toBe("payload.path");
    }
    expect(await counts()).toEqual({ schedules: 0, runs: 0 });
    expect(scheduler.calls).toEqual([]);
  });

  it("refuses a body that is not a JSON object, and push-only fields", async () => {
    expectError((await post([1, 2])).res, 400, "VALIDATION_ERROR");
    const withSource = await post({ type: "EMAIL", payload: email, scheduleAt: IN_ONE_HOUR, source: "erp" });
    expectError(withSource.res, 400, "VALIDATION_ERROR");
  });
});

describe("POST /api/schedules — hand-off failure (US1-AS10, FR-006)", () => {
  it("still answers 201, keeps the run pending and logs the failure", async () => {
    scheduler.failNext(1, new Error("engine unavailable"));
    const { res, correlationId } = await post({ type: "EMAIL", payload: email, scheduleAt: IN_ONE_HOUR });

    expect(res.status).toBe(201);
    const id = ScheduleSummarySchema.parse(res.body).id;
    expect((await db.prisma.taskRun.findFirst({ where: { scheduleId: id } }))?.status).toBe("pending");
    const failure = testApp
      .logs()
      .find((record) => record.correlationId === correlationId && record.event === "schedule.handoff_failed");
    expect(failure).toMatchObject({ scheduleId: id, attempt: 1, engine: "db" });
  });
});

describe("POST /api/schedules — optional Idempotency-Key (US1-AS11)", () => {
  const request = { type: "EMAIL", payload: email, scheduleAt: IN_ONE_HOUR };

  it("replays a repeated request: 200, the same schedule, nothing new", async () => {
    const first = await post(request, { "Idempotency-Key": "op-1" });
    const second = await post(request, { "Idempotency-Key": "op-1" });

    expect(first.res.status).toBe(201);
    expect(second.res.status).toBe(200);
    expect(second.res.headers["idempotent-replayed"]).toBe("true");
    expect(second.res.body).toEqual(first.res.body);
    expect(ScheduleSummarySchema.parse(second.res.body).idempotencyKey).toBe("op-1");
    expect(await counts()).toEqual({ schedules: 1, runs: 1 });
    expect(scheduler.scheduled).toHaveLength(1);
  });

  it("refuses the same key with a different request as IDEMPOTENCY_KEY_CONFLICT", async () => {
    await post(request, { "Idempotency-Key": "op-2" });
    const { res } = await post(
      { ...request, payload: { ...email, subject: "Other" } },
      { "Idempotency-Key": "op-2" },
    );

    expectError(res, 409, "IDEMPOTENCY_KEY_CONFLICT");
    expect(await counts()).toEqual({ schedules: 1, runs: 1 });
  });

  it("refuses a malformed key", async () => {
    const { res } = await post(request, { "Idempotency-Key": "not a key" });
    expect(expectError(res, 400, "VALIDATION_ERROR").details?.[0]?.path).toBe("Idempotency-Key");
  });
});
