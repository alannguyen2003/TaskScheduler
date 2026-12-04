// 002 T052 — PushSchedule: idempotent push with a source (US2, FR-015–FR-023).
import { IdempotencyKeyConflictError, Schedule, type JsonObject } from "@sta/domain";
import { beforeEach, describe, expect, it } from "vitest";
import { createScheduleTestKit, type ScheduleTestKit } from "../../testing/schedule-test-kit.js";
import { PushSchedule } from "./push-schedule.js";
import type { ScheduleDraft } from "./schedule-draft.js";

const NOW = "2026-12-04T10:00:00.000Z";
const DUE = "2026-12-04T12:00:00.000Z";
const email = { to: ["ops@example.test"], subject: "Invoice", body: "x" };

/** The push body without `idempotencyKey`, as the api parser passes it. */
const body = (overrides: JsonObject = {}): JsonObject => ({
  source: "erp",
  type: "EMAIL",
  payload: email,
  scheduleAt: DUE,
  ...overrides,
});

const draftOf = (raw: JsonObject): ScheduleDraft => ({
  type: "EMAIL",
  payload: raw.payload,
  timing: { scheduleAt: new Date(raw.scheduleAt as string) },
});

let kit: ScheduleTestKit;
let pushSchedule: PushSchedule;

const push = (key: string, raw: JsonObject = body(), source = raw.source as string) =>
  pushSchedule.execute({ idempotencyKey: key, source, rawRequest: raw, parseDraft: () => draftOf(raw) });

beforeEach(() => {
  kit = createScheduleTestKit({ now: NOW });
  pushSchedule = new PushSchedule(kit.deps, kit.options);
});

describe("PushSchedule", () => {
  it("AS1: creates the schedule with key and source recorded and hands off its first run", async () => {
    const result = await push("erp-1");

    expect(result.outcome).toBe("created");
    expect(result.schedule).toMatchObject({ source: "erp", idempotencyKey: "erp-1", status: "active" });
    expect(kit.scheduler.scheduled).toHaveLength(1);
    expect(kit.logger.byEvent("schedule.created")[0]?.fields).toMatchObject({
      entryPoint: "push",
      source: "erp",
    });
  });

  it("AS2: replays the same push with the schedule's current state, creating nothing", async () => {
    const first = await push("erp-1");
    const second = await push("erp-1");

    expect(second).toEqual({ outcome: "replayed", schedule: first.schedule });
    expect(kit.store.schedules.size).toBe(1);
    expect(kit.store.runs.size).toBe(1);
    expect(kit.scheduler.scheduled).toHaveLength(1);
  });

  it.each([
    ["payload", body({ payload: { ...email, subject: "Other" } })],
    ["timing", body({ scheduleAt: "2026-12-04T13:00:00.000Z" })],
    ["task type", body({ type: "FILE_READ", payload: { path: "a" } })],
    ["overrides", body({ maxAttempts: 5 })],
    ["source", body({ source: "crm" })],
  ])(
    "AS3: refuses the same key with a different %s and leaves the original unchanged",
    async (_what, other) => {
      const first = await push("erp-1");

      await expect(push("erp-1", other)).rejects.toThrow(IdempotencyKeyConflictError);
      expect(kit.store.schedules.size).toBe(1);
      expect(kit.store.schedules.get(first.schedule.id)?.source).toBe("erp");
    },
  );

  it("AS4: 20 concurrent identical pushes create one schedule, one run and one hand-off", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => push("erp-concurrent")));

    expect(results.filter((r) => r.outcome === "created")).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "replayed")).toHaveLength(19);
    expect(new Set(results.map((r) => r.schedule.id)).size).toBe(1);
    expect(kit.store.runs.size).toBe(1);
    expect(kit.scheduler.scheduled).toHaveLength(1);
  });

  it("AS5: replays a one-off push whose time has passed since it was accepted", async () => {
    await push("erp-1");
    kit.clock.set("2026-12-05T00:00:00.000Z");

    await expect(push("erp-1")).resolves.toMatchObject({ outcome: "replayed" });
  });

  it("AS6: replays a cancelled schedule as cancelled, without re-creating it", async () => {
    const first = await push("erp-1");
    const stored = kit.store.schedules.get(first.schedule.id);
    if (!stored) throw new Error("not stored");
    kit.store.schedules.set(stored.id, Schedule.rehydrate({ ...stored, status: "cancelled" }, []).snapshot());

    const replay = await push("erp-1");

    expect(replay).toMatchObject({ outcome: "replayed", schedule: { status: "cancelled", nextRunAt: null } });
    expect(kit.store.schedules.size).toBe(1);
  });

  it("AS8: treats a push that differs only in field order as the same request", async () => {
    await push("erp-1");
    const reordered: JsonObject = {
      scheduleAt: DUE,
      payload: { body: "x", subject: "Invoice", to: email.to },
      type: "EMAIL",
      source: "erp",
    };

    await expect(push("erp-1", reordered)).resolves.toMatchObject({ outcome: "replayed" });
  });

  it("shares one key space with create: a pushed key reused by a different request conflicts (FR-017)", async () => {
    await push("shared-key");
    const createLike = body();
    delete createLike.source;

    await expect(
      pushSchedule.execute({
        idempotencyKey: "shared-key",
        source: "erp",
        rawRequest: createLike,
        parseDraft: () => draftOf(createLike),
      }),
    ).rejects.toThrow(IdempotencyKeyConflictError);
  });
});
