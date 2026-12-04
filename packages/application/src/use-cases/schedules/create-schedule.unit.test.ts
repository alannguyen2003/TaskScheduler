// 002 T044 — CreateSchedule with in-memory doubles and FakeClock (Constitution V).
import {
  IdempotencyKeyConflictError,
  InvalidCronExpressionError,
  InvalidPayloadError,
  ScheduleInPastError,
  UnsupportedTaskTypeError,
  type JsonObject,
} from "@sta/domain";
import { beforeEach, describe, expect, it } from "vitest";
import { buildSchedule } from "../../testing/schedule-builders.js";
import { createScheduleTestKit, type ScheduleTestKit } from "../../testing/schedule-test-kit.js";
import { CreateSchedule } from "./create-schedule.js";
import type { ScheduleDraft } from "./schedule-draft.js";

const NOW = "2026-12-04T10:00:00.000Z";
const IN_ONE_HOUR = new Date("2026-12-04T11:00:00.000Z");
const email = {
  to: ["ops@example.test"],
  cc: [],
  bcc: [],
  subject: "Hi",
  body: "secret body",
  isHtml: false,
};

const onceDraft = (overrides: Partial<ScheduleDraft> = {}): ScheduleDraft => ({
  type: "EMAIL",
  payload: email,
  timing: { scheduleAt: IN_ONE_HOUR },
  ...overrides,
});

const raw = (draft: ScheduleDraft): JsonObject => ({
  type: draft.type,
  payload: draft.payload as JsonObject,
  ...("scheduleAt" in draft.timing ? { scheduleAt: draft.timing.scheduleAt.toISOString() } : {}),
  ...("cronExpr" in draft.timing ? { cronExpr: draft.timing.cronExpr } : {}),
});

let kit: ScheduleTestKit;
let createSchedule: CreateSchedule;

const create = (draft: ScheduleDraft, idempotencyKey?: string, rawRequest: JsonObject = raw(draft)) =>
  createSchedule.execute({ idempotencyKey, rawRequest, parseDraft: () => draft });

beforeEach(() => {
  kit = createScheduleTestKit({ now: NOW });
  createSchedule = new CreateSchedule(kit.deps, kit.options);
});

describe("CreateSchedule — one-off", () => {
  it("stores an active schedule with one pending run, hands it off once and answers the summary", async () => {
    const result = await create(onceDraft());

    expect(result.outcome).toBe("created");
    expect(result.schedule).toMatchObject({
      type: "EMAIL",
      status: "active",
      timing: { kind: "once", scheduleAt: IN_ONE_HOUR },
      source: null,
      idempotencyKey: null,
      maxAttempts: 3,
      timeoutMs: 15_000,
      nextRunAt: IN_ONE_HOUR,
      lastRun: null,
      createdAt: new Date(NOW),
    });
    const runs = kit.store.runsOf(result.schedule.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      status: "pending",
      scheduledAt: IN_ONE_HOUR,
      nextAttemptAt: IN_ONE_HOUR,
    });
    expect(kit.scheduler.scheduled).toEqual([
      { runId: runs[0]?.id, attempt: 1, dueAt: IN_ONE_HOUR, correlationId: "corr-test" },
    ]);
  });

  it("stores the origin correlation id (FR-007)", async () => {
    kit.correlation.id = "corr-origin";
    const { schedule } = await create(onceDraft());

    expect(kit.store.schedules.get(schedule.id)?.originCorrelationId).toBe("corr-origin");
    expect(kit.scheduler.scheduled[0]?.correlationId).toBe("corr-origin");
  });

  it("accepts a time one millisecond ahead and refuses now or the past (FR-002)", async () => {
    await expect(create(onceDraft({ timing: { scheduleAt: new Date(NOW) } }))).rejects.toThrow(
      ScheduleInPastError,
    );
    await expect(
      create(onceDraft({ timing: { scheduleAt: new Date("2026-12-04T09:00:00.000Z") } })),
    ).rejects.toThrow(ScheduleInPastError);
    await expect(
      create(onceDraft({ timing: { scheduleAt: new Date("2026-12-04T10:00:00.001Z") } })),
    ).resolves.toMatchObject({ outcome: "created" });
    expect(kit.store.schedules.size).toBe(1);
  });

  it("stores overrides, or the defaults in effect, per type (FR-004)", async () => {
    const overridden = await create(onceDraft({ maxAttempts: 7, timeoutMs: 2000 }));
    const fileRead = await create(onceDraft({ type: "FILE_READ", payload: { path: "a.csv" } }));

    expect(overridden.schedule).toMatchObject({ maxAttempts: 7, timeoutMs: 2000 });
    expect(fileRead.schedule).toMatchObject({ maxAttempts: 3, timeoutMs: 10_000 });
  });
});

describe("CreateSchedule — recurring", () => {
  const monday = new Date("2026-12-07T01:00:00.000Z");

  it("plans the first occurrence strictly after now in the default timezone", async () => {
    kit.cron.define({ expr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh", next: monday });
    const result = await create({
      type: "FILE_READ",
      payload: { path: "a.csv" },
      timing: { cronExpr: "0 8 * * 1-5" },
    });

    expect(result.schedule.timing).toEqual({
      kind: "cron",
      cronExpr: "0 8 * * 1-5",
      timezone: "Asia/Ho_Chi_Minh",
    });
    expect(result.schedule.nextRunAt).toEqual(monday);
    expect(kit.scheduler.scheduled.map((d) => d.dueAt)).toEqual([monday]);
  });

  it("uses an explicit timezone", async () => {
    kit.cron.define({ expr: "0 8 * * *", timezone: "Europe/Berlin", next: monday });
    const result = await create(onceDraft({ timing: { cronExpr: "0 8 * * *", timezone: "Europe/Berlin" } }));

    expect(result.schedule.timing).toMatchObject({ timezone: "Europe/Berlin" });
  });

  it("maps cron problems to their errors and stores nothing (FR-003)", async () => {
    kit.cron.define({ expr: "61 * * * *", timezone: "UTC", problem: "syntax" });
    kit.cron.define({ expr: "0 0 30 2 *", timezone: "UTC", problem: "no_future_occurrence" });
    kit.cron.define({ expr: "0 8 * * *", timezone: "Mars/X", problem: "timezone" });

    await expect(create(onceDraft({ timing: { cronExpr: "61 * * * *", timezone: "UTC" } }))).rejects.toThrow(
      InvalidCronExpressionError,
    );
    const noFuture = create(onceDraft({ timing: { cronExpr: "0 0 30 2 *", timezone: "UTC" } }));
    await expect(noFuture).rejects.toMatchObject({
      details: [{ path: "cronExpr", message: "no future occurrence" }],
    });
    await expect(
      create(onceDraft({ timing: { cronExpr: "0 8 * * *", timezone: "Mars/X" } })),
    ).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      details: [{ path: "timezone", message: "must be an IANA timezone name" }],
    });
    await expect(create(onceDraft({ timing: { cronExpr: "0 8 * *", timezone: "UTC" } }))).rejects.toThrow(
      InvalidCronExpressionError,
    );
    expect(kit.store.schedules.size).toBe(0);
    expect(kit.scheduler.calls).toEqual([]);
  });
});

describe("CreateSchedule — validation", () => {
  it("enforces the domain invariants before storing (defence in depth)", async () => {
    await expect(
      create(onceDraft({ type: "FILE_READ", payload: { path: "../../etc/passwd" } })),
    ).rejects.toThrow(InvalidPayloadError);
    await expect(create(onceDraft({ type: "SMS" as never }))).rejects.toThrow(UnsupportedTaskTypeError);
    expect(kit.store.schedules.size).toBe(0);
  });

  it("propagates the parser's error untouched", async () => {
    const parseError = new Error("ZodError stand-in");
    await expect(
      createSchedule.execute({
        rawRequest: {},
        parseDraft: () => {
          throw parseError;
        },
      }),
    ).rejects.toBe(parseError);
  });
});

describe("CreateSchedule — optional idempotency key (US1-AS11)", () => {
  it("replays the same request, creating and handing off nothing new", async () => {
    const first = await create(onceDraft(), "k-1");
    const second = await create(onceDraft(), "k-1");

    expect(second).toEqual({ outcome: "replayed", schedule: first.schedule });
    expect(kit.store.schedules.size).toBe(1);
    expect(kit.store.runs.size).toBe(1);
    expect(kit.scheduler.scheduled).toHaveLength(1);
    expect(kit.logger.byEvent("schedule.replayed")[0]?.fields).toMatchObject({
      scheduleId: first.schedule.id,
      entryPoint: "create",
      status: "active",
      engine: "db",
    });
  });

  it("treats a reordered body as the same request", async () => {
    await create(onceDraft(), "k-order");
    const draft = onceDraft();
    const reordered: JsonObject = {
      scheduleAt: IN_ONE_HOUR.toISOString(),
      payload: { ...email },
      type: "EMAIL",
    };

    await expect(create(draft, "k-order", reordered)).resolves.toMatchObject({ outcome: "replayed" });
  });

  it("replays even after the one-off time has passed, without parsing (FR-021)", async () => {
    await create(onceDraft(), "k-late");
    kit.clock.set("2026-12-05T00:00:00.000Z");
    let parsed = false;

    const replay = await createSchedule.execute({
      idempotencyKey: "k-late",
      rawRequest: raw(onceDraft()),
      parseDraft: () => {
        parsed = true;
        return onceDraft();
      },
    });

    expect(replay.outcome).toBe("replayed");
    expect(parsed).toBe(false);
  });

  it("refuses a different request with the same key and leaves the original unchanged", async () => {
    const first = await create(onceDraft(), "k-2");
    const different = onceDraft({ payload: { ...email, subject: "Other" } });

    await expect(create(different, "k-2")).rejects.toThrow(IdempotencyKeyConflictError);
    expect(kit.store.schedules.size).toBe(1);
    expect(kit.store.schedules.get(first.schedule.id)?.payload.value).toEqual(email);
    expect(kit.logger.byEvent("schedule.idempotency_conflict")).toHaveLength(1);
  });

  it("answers a lost key race as a replay or a conflict, never an error (FR-022)", async () => {
    const draft = onceDraft();

    // Another request with the same content wins between our lookup and our insert.
    let raced = false;
    kit.repository.beforeInsert = async () => {
      if (raced) return;
      raced = true;
      await create(draft, "k-race");
    };
    const loser = await create(draft, "k-race");

    expect(loser.outcome).toBe("replayed");
    expect(kit.store.schedules.size).toBe(1);
    expect(kit.scheduler.scheduled).toHaveLength(1);

    // A different request losing the same race is a conflict.
    kit.repository.beforeInsert = undefined;
    const other = buildSchedule({ key: "k-race-2", fingerprint: "e".repeat(64) });
    kit.repository.beforeInsert = async () => {
      kit.repository.beforeInsert = undefined;
      await kit.repository.insert(other.schedule, other.run);
    };
    await expect(create(draft, "k-race-2")).rejects.toThrow(IdempotencyKeyConflictError);
  });
});

describe("CreateSchedule — scheduler hand-off failure (FR-006, SC-007)", () => {
  it("still creates the schedule, keeps the run pending and logs the failure", async () => {
    kit.scheduler.failNext(1, new Error("engine down"));

    const result = await create(onceDraft());

    expect(result.outcome).toBe("created");
    const [run] = kit.store.runsOf(result.schedule.id);
    expect(run?.status).toBe("pending");
    const [failure] = kit.logger.byEvent("schedule.handoff_failed");
    expect(failure?.level).toBe("warn");
    expect(failure?.fields).toMatchObject({
      scheduleId: result.schedule.id,
      runId: run?.id,
      attempt: 1,
      engine: "db",
      dueAt: IN_ONE_HOUR.toISOString(),
    });
  });
});

describe("CreateSchedule — logging (FR-038)", () => {
  it("logs creation and hand-off with ids, attempt and engine, and never the payload", async () => {
    const result = await create(onceDraft(), "k-log");

    const runId = kit.store.runsOf(result.schedule.id)[0]?.id;
    expect(kit.logger.byEvent("schedule.created")[0]?.fields).toEqual({
      scheduleId: result.schedule.id,
      runId,
      attempt: 1,
      engine: "db",
      type: "EMAIL",
      timingKind: "once",
      entryPoint: "create",
      firstDueAt: IN_ONE_HOUR.toISOString(),
    });
    expect(kit.logger.byEvent("schedule.handed_off")[0]?.fields).toMatchObject({
      runId,
      attempt: 1,
      engine: "db",
    });
    const everything = JSON.stringify(kit.logger.entries);
    expect(everything).not.toContain("secret body");
    expect(everything).not.toContain("ops@example.test");
  });
});
