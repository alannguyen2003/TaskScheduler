// 002 T063 — US4 end to end: pause, resume and cancel on PostgreSQL, all 12 action × status
// combinations (SC-004), the clarified pause/resume semantics, and a concurrent pause + cancel.
import { CLOCK, SCHEDULER } from "@sta/application";
import { FakeClock, RecordingScheduler } from "@sta/application/testing";
import { ErrorEnvelopeSchema, RunViewPageSchema, ScheduleSummarySchema } from "@sta/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

const NOW = "2026-12-04T10:00:00.000Z";
const DUE = "2026-12-05T01:00:00.000Z";
const email = { to: ["ops@example.test"], subject: "s", body: "b" };

type Status = "active" | "paused" | "cancelled" | "completed";
type Action = "pause" | "resume" | "cancel";

let db: E2eDatabase;
let testApp: TestApp;
const scheduler = new RecordingScheduler();
const clock = new FakeClock(NOW);

const patch = (id: string, action: Action, body?: object) =>
  testApp.http.patch(`/api/schedules/${id}/${action}`).send(body);

async function createOnce(): Promise<string> {
  const res = await testApp.http
    .post("/api/schedules")
    .send({ type: "EMAIL", payload: email, scheduleAt: DUE });
  expect(res.status).toBe(201);
  return (res.body as { id: string }).id;
}

async function createCron(): Promise<string> {
  const res = await testApp.http
    .post("/api/schedules")
    .send({ type: "FILE_READ", payload: { path: "a.csv" }, cronExpr: "0 8 * * *" });
  expect(res.status).toBe(201);
  return (res.body as { id: string }).id;
}

/** A one-off schedule brought to `status` the way the system would. */
async function scheduleIn(status: Status): Promise<string> {
  const id = await createOnce();
  if (status === "paused") expect((await patch(id, "pause")).status).toBe(200);
  if (status === "cancelled") expect((await patch(id, "cancel")).status).toBe(200);
  if (status === "completed") {
    // Only execution (feature 003) completes a schedule; simulate its end state.
    await db.prisma.taskRun.updateMany({
      where: { scheduleId: id },
      data: { status: "success", nextAttemptAt: null, attemptCount: 1 },
    });
    await db.prisma.schedule.update({ where: { id }, data: { status: "completed", version: 1 } });
  }
  return id;
}

async function rowsOf(id: string) {
  return {
    schedule: await db.prisma.schedule.findUnique({ where: { id } }),
    runs: await db.prisma.taskRun.findMany({ where: { scheduleId: id }, orderBy: { scheduledAt: "asc" } }),
  };
}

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

describe("SC-004: every action from every status", () => {
  const outcome: Record<Action, Partial<Record<Status, Status>>> = {
    pause: { active: "paused" },
    resume: { paused: "active" },
    cancel: { active: "cancelled", paused: "cancelled" },
  };

  for (const action of ["pause", "resume", "cancel"] as const) {
    for (const status of ["active", "paused", "cancelled", "completed"] as const) {
      const expected = outcome[action][status];
      it(`${action} from ${status} → ${expected ?? "409, nothing changes"}`, async () => {
        const id = await scheduleIn(status);
        const before = await rowsOf(id);

        const res = await patch(id, action);

        if (expected) {
          expect(res.status).toBe(200);
          expect(ScheduleSummarySchema.parse(res.body).status).toBe(expected);
        } else {
          expect(res.status).toBe(409);
          const { error } = ErrorEnvelopeSchema.parse(res.body);
          expect(error.code).toBe("INVALID_STATE_TRANSITION");
          expect(error.details).toEqual([
            { path: "status", message: status },
            { path: "action", message: action },
          ]);
          expect(await rowsOf(id)).toEqual(before);
        }
      });
    }
  }
});

describe("pause and resume (US4, clarification 2026-12-04)", () => {
  it("AS1: pause holds the pending run, withdraws it, and shows no next run", async () => {
    const id = await createOnce();
    const res = await patch(id, "pause");

    expect(res.status).toBe(200);
    expect(ScheduleSummarySchema.parse(res.body)).toMatchObject({ status: "paused", nextRunAt: null });
    const { runs } = await rowsOf(id);
    expect(runs.map((run) => run.status)).toEqual(["pending"]);
    expect(scheduler.unscheduled).toEqual([runs[0]?.id]);
  });

  it("AS2: pause then resume before the time keeps the same single run and re-hands it off", async () => {
    const id = await createOnce();
    const [run] = (await rowsOf(id)).runs;
    await patch(id, "pause");
    const res = await patch(id, "resume");

    expect(ScheduleSummarySchema.parse(res.body)).toMatchObject({ status: "active", nextRunAt: DUE });
    const runs = RunViewPageSchema.parse((await testApp.http.get(`/api/schedules/${id}/runs`)).body).items;
    expect(runs.map((r) => [r.id, r.status, r.cancelReason])).toEqual([[run?.id, "pending", null]]);
    expect(scheduler.scheduled.filter((d) => d.runId === run?.id)).toHaveLength(2);
    expect(
      scheduler
        .current()
        .get(run?.id ?? "")
        ?.dueAt.toISOString(),
    ).toBe(DUE);
  });

  it("AS3: a recurring run missed while paused is cancelled (PAUSED) and the next occurrence is created", async () => {
    clock.set("2026-12-05T10:00:00.000Z"); // Saturday; 08:00 Vietnam = 01:00Z
    const id = await createCron();
    await patch(id, "pause");
    clock.set("2026-12-09T03:00:00.000Z"); // several occurrences later

    const res = await patch(id, "resume");

    expect(ScheduleSummarySchema.parse(res.body)).toMatchObject({
      status: "active",
      nextRunAt: "2026-12-10T01:00:00.000Z",
    });
    const { runs } = await rowsOf(id);
    expect(runs.map((r) => [r.scheduledAt.toISOString(), r.status, r.cancelReason])).toEqual([
      ["2026-12-06T01:00:00.000Z", "cancelled", "PAUSED"],
      ["2026-12-10T01:00:00.000Z", "pending", null],
    ]);
  });

  it("AS4: a one-off whose time passed while paused is due immediately at resume", async () => {
    const id = await createOnce();
    await patch(id, "pause");
    clock.set("2026-12-06T00:00:00.000Z");

    const res = await patch(id, "resume");

    expect(ScheduleSummarySchema.parse(res.body).nextRunAt).toBe("2026-12-06T00:00:00.000Z");
    const { runs } = await rowsOf(id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.scheduledAt.toISOString()).toBe(DUE);
    expect(scheduler.scheduled.at(-1)?.dueAt.toISOString()).toBe("2026-12-06T00:00:00.000Z");
  });

  it("ignores a request body on PATCH", async () => {
    const id = await createOnce();
    expect((await patch(id, "pause", { status: "cancelled" })).body).toMatchObject({ status: "paused" });
  });
});

describe("cancel (US4)", () => {
  it("AS5: cancels the schedule and its pending run with USER_CANCELLED, and withdraws it", async () => {
    const id = await createOnce();
    const res = await patch(id, "cancel");

    expect(ScheduleSummarySchema.parse(res.body)).toMatchObject({ status: "cancelled", nextRunAt: null });
    const { runs } = await rowsOf(id);
    expect(runs.map((r) => [r.status, r.cancelReason])).toEqual([["cancelled", "USER_CANCELLED"]]);
    expect(scheduler.unscheduled).toEqual([runs[0]?.id]);
  });

  it("AS7: a pause and a cancel at the same moment end as some serial order, losing no update", async () => {
    const id = await createOnce();

    const [pauseRes, cancelRes] = await Promise.all([patch(id, "pause"), patch(id, "cancel")]);

    expect(cancelRes.status).toBe(200);
    expect([200, 409]).toContain(pauseRes.status);
    const { schedule, runs } = await rowsOf(id);
    expect(schedule?.status).toBe("cancelled");
    expect(runs.map((r) => [r.status, r.cancelReason])).toEqual([["cancelled", "USER_CANCELLED"]]);
    expect(schedule?.version).toBe(pauseRes.status === 200 ? 2 : 1);
  });

  it("AS8: answers SCHEDULE_NOT_FOUND for an unknown id and VALIDATION_ERROR for a malformed one", async () => {
    const unknown = await patch("0193a3f2-0000-7000-8000-000000000000", "cancel");
    expect(unknown.status).toBe(404);
    expect(ErrorEnvelopeSchema.parse(unknown.body).error.code).toBe("SCHEDULE_NOT_FOUND");
    expect((await patch("abc", "pause")).status).toBe(400);
  });
});
