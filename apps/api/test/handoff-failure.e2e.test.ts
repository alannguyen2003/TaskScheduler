// 002 T069 — SC-007: with the scheduler hand-off unavailable, create, push and resume all still
// succeed, every affected run is stored as `pending`, and each failure is logged. Zero runs lost.
import { CLOCK, SCHEDULER } from "@sta/application";
import { FakeClock, RecordingScheduler } from "@sta/application/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

const DUE = "2026-12-05T01:00:00.000Z";
const email = { to: ["ops@example.test"], subject: "s", body: "b" };

let db: E2eDatabase;
let testApp: TestApp;
const scheduler = new RecordingScheduler();

beforeAll(async () => {
  db = await startE2eDatabase();
  testApp = await createTestApp({
    config: { databaseUrl: db.databaseUrl },
    overrides: [
      { provide: SCHEDULER, useValue: scheduler },
      { provide: CLOCK, useValue: new FakeClock("2026-12-04T10:00:00.000Z") },
    ],
  });
  scheduler.failNext(Infinity, new Error("engine unreachable"));
});

afterAll(async () => {
  await testApp?.close();
  await db?.stop();
});

const failuresFor = (correlationId: string) =>
  testApp
    .logs()
    .filter((record) => record.correlationId === correlationId && record.event === "schedule.handoff_failed");

describe("scheduler hand-off unavailable (SC-007)", () => {
  it("create, push and resume succeed; their runs stay pending and every failure is logged", async () => {
    const created = await testApp.http
      .post("/api/schedules")
      .set("X-Correlation-Id", "sc007-create")
      .send({ type: "EMAIL", payload: email, scheduleAt: DUE });
    const pushed = await testApp.http
      .post("/api/schedules/push")
      .set("X-Correlation-Id", "sc007-push")
      .send({ idempotencyKey: "sc007", source: "erp", type: "EMAIL", payload: email, scheduleAt: DUE });

    expect(created.status).toBe(201);
    expect(pushed.status).toBe(202);
    const createdId = (created.body as { id: string }).id;
    expect((await testApp.http.patch(`/api/schedules/${createdId}/pause`)).status).toBe(200);
    const resumed = await testApp.http
      .patch(`/api/schedules/${createdId}/resume`)
      .set("X-Correlation-Id", "sc007-resume");
    expect(resumed.status).toBe(200);

    const runs = await db.prisma.taskRun.findMany();
    expect(runs).toHaveLength(2);
    expect(runs.every((run) => run.status === "pending")).toBe(true);
    expect(scheduler.calls.filter((call) => call.kind === "schedule").every((call) => call.failed)).toBe(
      true,
    );

    for (const correlationId of ["sc007-create", "sc007-push", "sc007-resume"]) {
      const [failure] = failuresFor(correlationId);
      expect(failure, correlationId).toMatchObject({ level: "warn", engine: "db", attempt: 1 });
      expect(runs.map((run) => run.id)).toContain(failure?.runId);
      expect(failure?.scheduleId).toBeDefined();
    }
  });
});
