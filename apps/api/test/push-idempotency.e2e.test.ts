// 002 T050 — US2 end to end: idempotent push on PostgreSQL, including SC-001 (100 pushes with one
// key, 20 of them at the same moment → 1 schedule, 1 run, 1 hand-off, 99 replays).
import { CLOCK, SCHEDULER } from "@sta/application";
import { FakeClock, RecordingScheduler } from "@sta/application/testing";
import { ErrorEnvelopeSchema, ScheduleSummarySchema } from "@sta/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

const NOW = "2026-12-04T10:00:00.000Z";
const DUE = "2026-12-04T12:00:00.000Z";
const email = { to: ["billing@example.test"], subject: "Invoice 42", body: "Amount due" };

let db: E2eDatabase;
let testApp: TestApp;
const scheduler = new RecordingScheduler();
const clock = new FakeClock(NOW);

const pushBody = (overrides: Record<string, unknown> = {}) => ({
  idempotencyKey: "erp-invoice-42",
  source: "erp",
  type: "EMAIL",
  payload: email,
  scheduleAt: DUE,
  ...overrides,
});

const push = (body: unknown) => testApp.http.post("/api/schedules/push").send(body as object);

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
  clock.set(NOW);
});

describe("POST /api/schedules/push (US2)", () => {
  it("AS1: accepts a new push with key and source recorded and hands off the first run", async () => {
    const res = await push(pushBody());

    expect(res.status).toBe(202);
    expect(res.headers["idempotent-replayed"]).toBe("false");
    expect(ScheduleSummarySchema.parse(res.body)).toMatchObject({
      source: "erp",
      idempotencyKey: "erp-invoice-42",
      status: "active",
      nextRunAt: DUE,
    });
    expect(scheduler.scheduled).toHaveLength(1);
  });

  it("AS2: answers a repeat as a replay of the current state, creating and handing off nothing", async () => {
    const first = await push(pushBody());
    const second = await push(pushBody());

    expect(second.status).toBe(200);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect(second.body).toEqual(first.body);
    expect(await counts()).toEqual({ schedules: 1, runs: 1 });
    expect(scheduler.scheduled).toHaveLength(1);
    expect(testApp.logs().some((record) => record.event === "schedule.replayed")).toBe(true);
  });

  it.each([
    ["payload", { payload: { ...email, subject: "Other" } }],
    ["timing", { scheduleAt: "2026-12-04T13:00:00.000Z" }],
    ["type", { type: "FILE_READ", payload: { path: "a.csv" } }],
    ["overrides", { maxAttempts: 5 }],
    ["source", { source: "crm" }],
  ])("AS3: refuses the same key with a different %s; the original is unchanged", async (_what, change) => {
    const first = await push(pushBody());
    const res = await push(pushBody(change));

    expect(res.status).toBe(409);
    expect(ErrorEnvelopeSchema.parse(res.body).error.code).toBe("IDEMPOTENCY_KEY_CONFLICT");
    const stored = await db.prisma.schedule.findUnique({ where: { id: (first.body as { id: string }).id } });
    expect(stored).toMatchObject({ source: "erp", version: 0, status: "active" });
    expect(await counts()).toEqual({ schedules: 1, runs: 1 });
  });

  it("AS4 / SC-001: 100 pushes with one key, 20 at once, give 1 schedule, 1 run, 1 hand-off, 99 replays", async () => {
    const concurrent = await Promise.all(Array.from({ length: 20 }, () => push(pushBody())));
    const sequential = [];
    for (let i = 0; i < 80; i += 1) sequential.push(await push(pushBody()));
    const all = [...concurrent, ...sequential];

    expect(all.filter((res) => res.status === 202)).toHaveLength(1);
    expect(
      all.filter((res) => res.status === 200 && res.headers["idempotent-replayed"] === "true"),
    ).toHaveLength(99);
    expect(new Set(all.map((res) => (res.body as { id: string }).id)).size).toBe(1);
    expect(await counts()).toEqual({ schedules: 1, runs: 1 });
    expect(scheduler.scheduled).toHaveLength(1);
  });

  it("AS5: replays a one-off push after its time has passed instead of refusing it", async () => {
    await push(pushBody());
    clock.set("2026-12-05T00:00:00.000Z");

    expect((await push(pushBody())).status).toBe(200);
  });

  it("AS6: replays a cancelled schedule as cancelled, without re-creating it", async () => {
    const first = await push(pushBody());
    const id = (first.body as { id: string }).id;
    await db.prisma.taskRun.updateMany({
      where: { scheduleId: id },
      data: { status: "cancelled", cancelReason: "USER_CANCELLED", nextAttemptAt: null },
    });
    await db.prisma.schedule.update({ where: { id }, data: { status: "cancelled", version: 1 } });

    const replay = await push(pushBody());

    expect(replay.status).toBe(200);
    expect(ScheduleSummarySchema.parse(replay.body)).toMatchObject({
      id,
      status: "cancelled",
      nextRunAt: null,
    });
    expect(await counts()).toEqual({ schedules: 1, runs: 1 });
  });

  it("AS7: refuses a push without a key or a source", async () => {
    const { idempotencyKey: _key, ...noKey } = pushBody();
    const { source: _source, ...noSource } = pushBody();

    for (const body of [noKey, noSource]) {
      const res = await push(body);
      expect(res.status).toBe(400);
      expect(ErrorEnvelopeSchema.parse(res.body).error.code).toBe("VALIDATION_ERROR");
    }
    expect(await counts()).toEqual({ schedules: 0, runs: 0 });
  });

  it("AS8: treats a push that differs only in field order as the same request", async () => {
    await push(pushBody());
    const reordered = {
      scheduleAt: DUE,
      payload: { body: email.body, to: email.to, subject: email.subject },
      type: "EMAIL",
      source: "erp",
      idempotencyKey: "erp-invoice-42",
    };

    expect((await push(reordered)).status).toBe(200);
  });

  it("FR-017: a key first used on create conflicts with a push of the same task", async () => {
    const { idempotencyKey, source: _source, ...createBody } = pushBody();
    const created = await testApp.http
      .post("/api/schedules")
      .set("Idempotency-Key", idempotencyKey)
      .send(createBody);
    expect(created.status).toBe(201);

    const res = await push(pushBody());
    expect(res.status).toBe(409);
  });

  it("checks the key before validating the rest: a replay of a now-invalid request still succeeds", async () => {
    await push(pushBody());

    // Same content as before, so the fingerprint matches: answered from storage, never re-validated.
    clock.set("2030-01-01T00:00:00.000Z");
    expect((await push(pushBody())).status).toBe(200);
  });
});
