// 003 T074 — RecoverStalledRuns (research R9): running attempts that outlived their timeout plus
// the stall grace are ended as stalled, and their retries handed off, exactly once (FR-025, FR-026).
import { describe, expect, it, beforeEach } from "vitest";
import type { JsonValue } from "@sta/domain";
import type { TaskExecutor } from "../../ports/task-executor.js";
import { buildRunningRun } from "../../testing/execution-builders.js";
import { createExecutionTestKit, type ExecutionTestKit } from "../../testing/execution-test-kit.js";
import { ExecuteRun } from "./execute-run.js";
import { RecoverStalledRuns } from "./recover-stalled-runs.js";

const GRACE_MS = 30_000;
const TIMEOUT_MS = 15_000; // buildSchedule's default

let kit: ExecutionTestKit;
let recovery: RecoverStalledRuns;

const recoveryDeps = () => ({ ...kit.deps, queries: kit.queries });

beforeEach(() => {
  kit = createExecutionTestKit({ now: "2026-12-04T10:00:00.000Z" });
  recovery = new RecoverStalledRuns(recoveryDeps(), { ...kit.options, stallGraceMs: GRACE_MS });
});

/** A one-off schedule whose run is `running` on attempt `attemptNo`, started at `startedAt`. */
async function seedRunning(startedAt: Date, attemptNo = 1, maxAttempts = 3) {
  const { scheduleId, runId } = await kit.seedSchedule({
    correlationId: "corr-origin",
    maxAttempts,
    now: new Date(startedAt.getTime() - 120_000),
    firstDueAt: new Date(startedAt.getTime() - 60_000),
  });
  kit.store.runs.delete(runId);
  const seeded = buildRunningRun(scheduleId, {
    runId,
    scheduledAt: new Date(startedAt.getTime() - 60_000),
    currentAt: startedAt,
    attemptNo,
  });
  kit.store.seedExecution(seeded);
  return { scheduleId, runId };
}

const stalledSince = (ms: number) => new Date(kit.clock.now().getTime() - ms);

describe("RecoverStalledRuns", () => {
  it("ends a stalled attempt as stalled/RUN_STALLED and hands off its retry", async () => {
    const startedAt = stalledSince(TIMEOUT_MS + GRACE_MS + 1);
    const { scheduleId, runId } = await seedRunning(startedAt);

    const result = await recovery.execute();

    expect(result).toEqual({ recovered: 1 });
    const [attempt] = kit.store.attemptsOf(runId);
    expect(attempt).toMatchObject({
      outcome: "stalled",
      errorCode: "RUN_STALLED",
      finishedAt: kit.clock.now(),
    });
    const run = kit.store.runs.get(runId);
    expect(run).toMatchObject({ status: "retrying", attemptCount: 1 });
    expect(run?.lastError).toMatchObject({ code: "RUN_STALLED", retryable: true });
    expect(kit.scheduler.current().get(runId)).toMatchObject({ attempt: 2, dueAt: run?.nextAttemptAt });
    expect(kit.logger.byEvent("run.stalled_recovered")[0]).toMatchObject({
      level: "warn",
      fields: {
        scheduleId,
        runId,
        attempt: 1,
        engine: "db",
        startedAt: startedAt.toISOString(),
        stalledForMs: TIMEOUT_MS + GRACE_MS + 1,
      },
    });
  });

  it("leaves an attempt alone while it is within its timeout plus the grace", async () => {
    const { runId } = await seedRunning(stalledSince(TIMEOUT_MS + GRACE_MS - 1));

    expect(await recovery.execute()).toEqual({ recovered: 0 });
    expect(kit.store.runs.get(runId)?.status).toBe("running");
    expect(kit.scheduler.calls).toEqual([]);
  });

  it("fails the run when the stalled attempt was its last allowed one", async () => {
    const { scheduleId, runId } = await seedRunning(stalledSince(60_000), 3, 3);

    await recovery.execute();

    expect(kit.store.runs.get(runId)).toMatchObject({ status: "failed", attemptCount: 3 });
    expect(kit.store.schedules.get(scheduleId)?.status).toBe("completed");
    expect(kit.scheduler.calls).toEqual([]);
  });

  it("recovers a run once when two recoverers race (FR-026)", async () => {
    const { runId } = await seedRunning(stalledSince(60_000));
    const rival = new RecoverStalledRuns(recoveryDeps(), { ...kit.options, stallGraceMs: GRACE_MS });
    let rivalResult: { recovered: number } | undefined;
    kit.repository.beforeSave = async () => {
      kit.repository.beforeSave = undefined;
      rivalResult = await rival.execute(); // saves first; the outer save then loses the race
    };

    const result = await recovery.execute();

    expect(result.recovered + (rivalResult?.recovered ?? 0)).toBe(1);
    expect(kit.store.attemptsOf(runId).filter((a) => a.outcome === "stalled")).toHaveLength(1);
    expect(kit.logger.byEvent("run.stalled_recovered")).toHaveLength(1);
    expect(kit.scheduler.calls.filter((call) => call.kind === "schedule")).toHaveLength(1);
  });

  it("discards the original executor's result when it finishes after recovery (US4 scenario 2)", async () => {
    let finishLate: (value: JsonValue) => void = () => undefined;
    const slow: TaskExecutor = {
      type: "EMAIL",
      execute: () =>
        new Promise<JsonValue>((resolve) => {
          finishLate = resolve;
        }),
    };
    const executeRun = new ExecuteRun({ ...kit.deps, executors: { get: () => slow } }, kit.options);
    const { runId, dueAt } = await kit.seedSchedule({ correlationId: "corr-origin" });
    kit.clock.set(dueAt);
    const handled = executeRun.execute({ runId, attempt: 1, dueAt, correlationId: "corr-delivery" });
    for (let i = 0; i < 50 && kit.store.runs.get(runId)?.status !== "running"; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(kit.store.runs.get(runId)?.status).toBe("running");

    // The worker looks lost: time jumps past timeout + grace without firing the attempt's timer.
    kit.clock.set(new Date(dueAt.getTime() + TIMEOUT_MS + GRACE_MS + 1));
    expect(await recovery.execute()).toEqual({ recovered: 1 });
    finishLate({ sent: true });
    await handled;

    expect(kit.store.runs.get(runId)).toMatchObject({ status: "retrying" });
    expect(kit.store.runs.get(runId)?.lastError).toMatchObject({ code: "RUN_STALLED" });
    expect(kit.store.attemptsOf(runId).map((a) => a.outcome)).toEqual(["stalled"]);
    expect(kit.logger.byEvent("run.late_result_discarded")[0]?.fields).toMatchObject({
      runId,
      outcome: "success",
    });
  });

  it("reports the pass as stall_recovery.completed: info when it recovered, debug otherwise", async () => {
    await recovery.execute();
    expect(kit.logger.byEvent("stall_recovery.completed")[0]).toMatchObject({
      level: "debug",
      fields: { recovered: 0, durationMs: 0 },
    });

    await seedRunning(stalledSince(60_000));
    await recovery.execute();
    expect(kit.logger.byEvent("stall_recovery.completed")[1]).toMatchObject({
      level: "info",
      fields: { recovered: 1 },
    });
  });

  it("asks for at most 100 stalled runs per pass, with the configured grace", async () => {
    const seen: [Date, number, number][] = [];
    const spying = new RecoverStalledRuns(
      {
        ...recoveryDeps(),
        queries: {
          findStalled: (now, graceMs, limit) => {
            seen.push([now, graceMs, limit]);
            return Promise.resolve([]);
          },
          findDueForHandOff: () => Promise.resolve([]),
          findActiveCronWithoutPending: () => Promise.resolve([]),
        },
      },
      { ...kit.options, stallGraceMs: GRACE_MS },
    );

    await spying.execute();

    expect(seen).toEqual([[kit.clock.now(), GRACE_MS, 100]]);
  });

  it("logs a run it cannot recover and carries on with the others", async () => {
    const first = await seedRunning(stalledSince(60_000));
    const second = await seedRunning(stalledSince(61_000));
    const broken = [first.runId, second.runId].sort()[0];
    kit.repository.beforeSave = (schedule) => {
      if (schedule.liveRuns.some((run) => run.id === broken)) throw new Error("db write failed");
    };

    const result = await recovery.execute();

    expect(result).toEqual({ recovered: 1 });
    expect(kit.logger.byEvent("stall_recovery.failed")[0]).toMatchObject({
      level: "warn",
      fields: { runId: broken },
    });
  });

  it("logs stall_recovery.failed and resolves when the query itself fails", async () => {
    const failing = new RecoverStalledRuns(
      {
        ...recoveryDeps(),
        queries: {
          findStalled: () => Promise.reject(new Error("db down")),
          findDueForHandOff: () => Promise.resolve([]),
          findActiveCronWithoutPending: () => Promise.resolve([]),
        },
      },
      { ...kit.options, stallGraceMs: GRACE_MS },
    );

    await expect(failing.execute()).resolves.toEqual({ recovered: 0 });
    expect(kit.logger.byEvent("stall_recovery.failed")[0]?.level).toBe("error");
  });
});
