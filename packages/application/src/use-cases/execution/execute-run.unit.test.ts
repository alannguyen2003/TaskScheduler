// 003 T039 — ExecuteRun, the delivery handler (research R4), US1 part: one-off runs execute once,
// are fully recorded, and every way a delivery can be refused changes nothing.
// 003 T061 — US2: failed attempts are retried with backoff, then given up (FR-016–FR-021).
// 003 T066 — US3: recurring schedules keep firing without pile-ups (FR-009, FR-010, FR-013,
// FR-022). DST (scenario 8) stays covered by 002's cron contract; here only the timezone and the
// base time passed to the calculator are checked.
import { TaskError, type JsonValue } from "@sta/domain";
import { beforeEach, describe, expect, it } from "vitest";
import type { ScheduledDelivery } from "../../ports/scheduler.js";
import type { TaskExecutor } from "../../ports/task-executor.js";
import { buildRetryingRun, buildRunningRun } from "../../testing/execution-builders.js";
import {
  createExecutionTestKit,
  TEST_EXECUTION_POLICY,
  type ExecutionTestKit,
} from "../../testing/execution-test-kit.js";
import { FakeHasher } from "../../testing/fake-hasher.js";
import { InMemoryScheduleQueries } from "../../testing/in-memory-schedule-store.js";
import { nextTestId } from "../../testing/schedule-builders.js";
import { TEST_SCHEDULE_DEFAULTS } from "../../testing/schedule-test-kit.js";
import { Script } from "../../testing/scripted-executor.js";
import { CancelSchedule } from "../schedules/cancel-schedule.js";
import { PauseSchedule } from "../schedules/pause-schedule.js";
import { ResumeSchedule } from "../schedules/resume-schedule.js";
import type { ScheduleDeps, ScheduleUseCaseOptions } from "../schedules/schedule-deps.js";
import { ExecuteRun } from "./execute-run.js";

let kit: ExecutionTestKit;

/** Lets pending promise work run until `condition` holds (no real time passes on the FakeClock). */
async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !condition(); i += 1) await new Promise((resolve) => setImmediate(resolve));
  if (!condition()) throw new Error("condition never held");
}
let useCase: ExecuteRun;
let scheduleId: string;
let runId: string;
let dueAt: Date;

const delivery = (overrides: Partial<ScheduledDelivery> = {}): ScheduledDelivery => ({
  runId,
  attempt: 1,
  dueAt,
  correlationId: "corr-delivery",
  ...overrides,
});

beforeEach(async () => {
  kit = createExecutionTestKit();
  useCase = new ExecuteRun(kit.deps, kit.options);
  ({ scheduleId, runId, dueAt } = await kit.seedSchedule({ correlationId: "corr-origin" }));
  kit.clock.set(new Date(dueAt.getTime() + 40));
});

describe("ExecuteRun: a due one-off run", () => {
  it("runs once and ends as success, with one complete attempt and a completed schedule", async () => {
    kit.executor.script(Script.succeed({ sent: 1 }));

    await expect(useCase.execute(delivery())).resolves.toBeUndefined();

    expect(kit.executor.calls).toHaveLength(1);
    expect(kit.executor.calls[0]).toMatchObject({ runId, attempt: 1, type: "EMAIL" });
    expect(kit.store.runs.get(runId)).toMatchObject({
      status: "success",
      attemptCount: 1,
      result: { sent: 1 },
      nextAttemptAt: null,
    });
    const attempts = kit.store.attemptsOf(runId);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      attemptNo: 1,
      dueAt,
      startedAt: new Date(dueAt.getTime() + 40),
      finishedAt: new Date(dueAt.getTime() + 40),
      lagMs: 40,
      outcome: "success",
    });
    expect(kit.store.schedules.get(scheduleId)?.status).toBe("completed");
    expect(kit.logger.byEvent("schedule.completed")[0]?.fields).toMatchObject({
      scheduleId,
      finalRunStatus: "success",
    });
  });

  it("records the attempt under its own correlation id, distinct from the delivery's", async () => {
    await useCase.execute(delivery());

    const [attempt] = kit.store.attemptsOf(runId);
    expect(attempt?.correlationId).toBeDefined();
    expect(attempt?.correlationId).not.toBe("corr-delivery");
    expect(attempt?.correlationId).not.toBe("corr-origin");
  });

  it("logs the start and the success with the execution fields, and never the payload or result", async () => {
    kit.executor.script(Script.succeed({ secret: "result-value" }));

    await useCase.execute(delivery());

    const started = kit.logger.byEvent("run.attempt_started")[0]?.fields;
    expect(started).toMatchObject({
      scheduleId,
      runId,
      attempt: 1,
      engine: "db",
      originCorrelationId: "corr-origin",
      deliveryCorrelationId: "corr-delivery",
      dueAt: dueAt.toISOString(),
      lagMs: 40,
      timeoutMs: 15_000,
      type: "EMAIL",
    });
    expect(kit.logger.byEvent("run.attempt_succeeded")[0]?.fields).toMatchObject({
      scheduleId,
      runId,
      attempt: 1,
      durationMs: 0,
    });
    const everything = JSON.stringify(kit.logger.entries);
    expect(everything).not.toContain("result-value");
    expect(everything).not.toContain("ops@example.test");
  });

  it("records a timed-out attempt with outcome timeout and TASK_TIMEOUT", async () => {
    kit.executor.script(Script.hang());

    const handled = useCase.execute(delivery());
    await until(() => kit.clock.pendingTimers() > 0); // the timeout timer starts after the claim is saved
    await kit.clock.advance(15_000);
    await handled;

    expect(kit.store.attemptsOf(runId)[0]).toMatchObject({
      outcome: "timeout",
      errorCode: "TASK_TIMEOUT",
      finishedAt: new Date(dueAt.getTime() + 40 + 15_000),
    });
    expect(kit.logger.byEvent("run.attempt_timed_out")[0]?.fields).toMatchObject({
      runId,
      timeoutMs: 15_000,
    });
  });
});

describe("ExecuteRun: deliveries that change nothing", () => {
  it("skips an unknown run with a warning, scheduleId null, and resolves", async () => {
    const unknown = nextTestId();

    await expect(useCase.execute(delivery({ runId: unknown }))).resolves.toBeUndefined();

    const [skipped] = kit.logger.byEvent("run.delivery_skipped");
    expect(skipped?.level).toBe("warn");
    expect(skipped?.fields).toMatchObject({
      reason: "run_not_found",
      scheduleId: null,
      runId: unknown,
      attempt: 1,
    });
    expect(kit.executor.calls).toHaveLength(0);
  });

  it.each(["paused", "cancelled"] as const)("skips a run of a %s schedule", async (status) => {
    kit.store.setScheduleStatus(scheduleId, status);
    const before = structuredClone(kit.store.runs.get(runId));

    await useCase.execute(delivery());

    expect(kit.logger.byEvent("run.delivery_skipped")[0]?.fields).toMatchObject({
      reason: "schedule_not_active",
      scheduleId,
    });
    expect(kit.store.runs.get(runId)).toEqual(before);
    expect(kit.store.attemptsOf(runId)).toEqual([]);
    expect(kit.executor.calls).toHaveLength(0);
  });

  it("treats a duplicate delivery as a no-op", async () => {
    await useCase.execute(delivery());
    const version = kit.store.schedules.get(scheduleId)?.version;

    await useCase.execute(delivery());

    expect(kit.executor.calls).toHaveLength(1);
    expect(kit.store.attemptsOf(runId)).toHaveLength(1);
    expect(kit.store.schedules.get(scheduleId)?.version).toBe(version);
    // The one-off schedule is completed by now, so rule 1 refuses the delivery first.
    expect(kit.logger.byEvent("run.delivery_skipped").at(-1)?.fields).toMatchObject({
      reason: "schedule_not_active",
    });
  });

  it("runs the executor once when two deliveries race (US1 scenario 3)", async () => {
    const second = new ExecuteRun(kit.deps, kit.options);
    let raced = false;
    kit.repository.beforeSave = async () => {
      if (raced) return;
      raced = true;
      await second.execute(delivery({ correlationId: "corr-other" }));
    };

    await useCase.execute(delivery());

    expect(kit.executor.calls).toHaveLength(1);
    expect(kit.store.attemptsOf(runId)).toHaveLength(1);
    expect(kit.store.runs.get(runId)?.status).toBe("success");
  });
});

describe("ExecuteRun: infrastructure failures reject so the engine redelivers (R2)", () => {
  it("logs run.handling_failed at the load stage with scheduleId null, then rejects", async () => {
    kit.repository.findByRunId = () => Promise.reject(new Error("db down"));

    await expect(useCase.execute(delivery())).rejects.toThrow("db down");

    expect(kit.logger.byEvent("run.handling_failed")[0]?.fields).toMatchObject({
      stage: "load",
      scheduleId: null,
      runId,
      attempt: 1,
    });
  });

  it("logs run.handling_failed at the begin stage with the schedule id, then rejects", async () => {
    kit.repository.beforeSave = () => Promise.reject(new Error("db down"));

    await expect(useCase.execute(delivery())).rejects.toThrow("db down");

    expect(kit.logger.byEvent("run.handling_failed")[0]?.fields).toMatchObject({
      stage: "begin",
      scheduleId,
    });
    expect(kit.executor.calls).toHaveLength(0);
  });

  it("logs run.handling_failed at the finish stage after the executor ran, then rejects", async () => {
    let saves = 0;
    kit.repository.beforeSave = () => {
      saves += 1;
      return saves > 1 ? Promise.reject(new Error("db down")) : undefined;
    };

    await expect(useCase.execute(delivery())).rejects.toThrow("db down");

    expect(kit.executor.calls).toHaveLength(1);
    expect(kit.logger.byEvent("run.handling_failed")[0]?.fields).toMatchObject({
      stage: "finish",
      scheduleId,
    });
    expect(kit.store.runs.get(runId)?.status).toBe("running");
  });
});

// ---- T061: US2, retries ---------------------------------------------------------------------------

/** The most recent hand-off the worker made for the run under test. */
function lastHandOff(): ScheduledDelivery {
  const delivery = kit.scheduler.scheduled.filter((d) => d.runId === runId).at(-1);
  if (!delivery) throw new Error("no hand-off");
  return delivery;
}

/** Delivers the planned retry at its due time, as the engine would. */
async function deliverPlannedRetry(): Promise<ScheduledDelivery> {
  const next = lastHandOff();
  kit.clock.set(next.dueAt);
  await useCase.execute(next);
  return next;
}

/** The 002 lifecycle use cases over the same in-memory store, for pause/cancel/resume mid-run. */
function lifecycle() {
  const deps: ScheduleDeps = {
    repository: kit.repository,
    queries: new InMemoryScheduleQueries(kit.store),
    scheduler: kit.scheduler,
    cron: kit.cron,
    hasher: new FakeHasher(),
    clock: kit.clock,
    ids: { next: nextTestId },
    logger: kit.logger,
    correlation: kit.correlation,
  };
  const options: ScheduleUseCaseOptions = { defaults: TEST_SCHEDULE_DEFAULTS, engine: "db" };
  return {
    pause: new PauseSchedule(deps, options),
    cancel: new CancelSchedule(deps, options),
    resume: new ResumeSchedule(deps, options),
  };
}

/** An executor that runs `during` while the attempt executes, then fails retryably. */
function failingAfter(during: () => Promise<unknown>): ExecuteRun {
  const executor: TaskExecutor = {
    type: "EMAIL",
    execute: async (): Promise<JsonValue> => {
      await during();
      throw new TaskError("SMTP_DOWN", "smtp unreachable", true);
    },
  };
  return new ExecuteRun({ ...kit.deps, executors: { get: () => executor } }, kit.options);
}

describe("ExecuteRun: retries (US2)", () => {
  it("scenario 1: fail, fail, then success → 3 attempts and a successful run", async () => {
    kit.executor.script(Script.failRetryable(), Script.failRetryable(), Script.succeed({ sent: 1 }));

    await useCase.execute(delivery());
    expect((await deliverPlannedRetry()).attempt).toBe(2);
    expect((await deliverPlannedRetry()).attempt).toBe(3);

    expect(kit.executor.calls.map((call) => call.attempt)).toEqual([1, 2, 3]);
    expect(kit.store.attemptsOf(runId).map((a) => a.outcome)).toEqual(["failed", "failed", "success"]);
    expect(kit.store.runs.get(runId)).toMatchObject({
      status: "success",
      attemptCount: 3,
      result: { sent: 1 },
    });
    expect(kit.store.schedules.get(scheduleId)?.status).toBe("completed");
  });

  it("scenario 2: always failing → exactly maxAttempts attempts, run failed, one-off completed", async () => {
    kit.executor.script(
      Script.failRetryable("SMTP_DOWN"),
      Script.failRetryable("SMTP_DOWN"),
      Script.failRetryable("SMTP_DOWN"),
    );

    await useCase.execute(delivery());
    await deliverPlannedRetry();
    await deliverPlannedRetry();

    expect(kit.executor.calls).toHaveLength(3);
    expect(kit.store.attemptsOf(runId)).toHaveLength(3);
    expect(kit.store.runs.get(runId)).toMatchObject({
      status: "failed",
      attemptCount: 3,
      nextAttemptAt: null,
      lastError: { code: "SMTP_DOWN", retryable: true },
    });
    expect(kit.store.schedules.get(scheduleId)?.status).toBe("completed");
    expect(kit.scheduler.scheduled.filter((d) => d.runId === runId)).toHaveLength(2);
    expect(kit.logger.byEvent("run.failed")[0]?.fields).toMatchObject({
      errorCode: "SMTP_DOWN",
      attempts: 3,
    });
    expect(kit.logger.byEvent("schedule.completed")[0]?.fields).toMatchObject({ finalRunStatus: "failed" });
  });

  it("scenario 3: a permanent failure on attempt 1 fails the run without a retry", async () => {
    kit.executor.script(Script.failPermanent("BAD_TEMPLATE"));

    await useCase.execute(delivery());

    expect(kit.store.runs.get(runId)).toMatchObject({ status: "failed", attemptCount: 1 });
    expect(kit.scheduler.scheduled).toEqual([]);
    expect(kit.logger.byEvent("run.attempt_failed")[0]?.fields).toMatchObject({
      errorCode: "BAD_TEMPLATE",
      retryable: false,
    });
    expect(kit.logger.byEvent("run.attempt_failed")[0]?.fields).not.toHaveProperty("err");
  });

  it("scenario 4: retry waits fall in 1–2 s, 2–4 s and 4–8 s (equal jitter, seeded)", async () => {
    ({ scheduleId, runId, dueAt } = await kit.seedSchedule({ maxAttempts: 4 }));
    kit.clock.set(dueAt);
    kit.executor.script(
      Script.failRetryable(),
      Script.failRetryable(),
      Script.failRetryable(),
      Script.succeed(),
    );

    const waits: number[] = [];
    await useCase.execute(delivery());
    for (let n = 1; n <= 3; n += 1) {
      const failedAt = kit.store.attemptsOf(runId)[n - 1]?.finishedAt?.getTime() ?? NaN;
      waits.push(lastHandOff().dueAt.getTime() - failedAt);
      await deliverPlannedRetry();
    }

    expect(waits[0]).toBeGreaterThanOrEqual(1000);
    expect(waits[0]).toBeLessThan(2000);
    expect(waits[1]).toBeGreaterThanOrEqual(2000);
    expect(waits[1]).toBeLessThan(4000);
    expect(waits[2]).toBeGreaterThanOrEqual(4000);
    expect(waits[2]).toBeLessThan(8000);
    expect(kit.logger.byEvent("run.retry_scheduled").map((e) => e.fields.delayMs)).toEqual(waits);
    expect(kit.logger.byEvent("run.retry_scheduled")[0]?.fields).toMatchObject({ nextAttempt: 2 });
  });

  it("scenario 5: an unclassified throw is recorded as EXECUTOR_ERROR (retryable) and the handler resolves", async () => {
    kit.executor.script(Script.throwUnclassified("boom"));

    await expect(useCase.execute(delivery())).resolves.toBeUndefined();

    expect(kit.store.attemptsOf(runId)[0]).toMatchObject({ outcome: "failed", errorCode: "EXECUTOR_ERROR" });
    expect(kit.store.runs.get(runId)).toMatchObject({
      status: "retrying",
      lastError: { code: "EXECUTOR_ERROR", retryable: true },
    });
    const failed = kit.logger.byEvent("run.attempt_failed")[0]?.fields;
    expect(failed).toMatchObject({ errorCode: "EXECUTOR_ERROR", retryable: true });
    expect(failed?.err).toBeInstanceOf(Error);
  });

  it("scenario 6: maxAttempts = 1 → no retry", async () => {
    ({ scheduleId, runId, dueAt } = await kit.seedSchedule({ maxAttempts: 1 }));
    kit.clock.set(dueAt);
    kit.executor.script(Script.failRetryable());

    await useCase.execute(delivery());

    expect(kit.store.runs.get(runId)).toMatchObject({ status: "failed", attemptCount: 1 });
    expect(kit.scheduler.scheduled).toEqual([]);
  });

  it("scenario 7: a retry planned while paused is held, then ResumeSchedule hands it off", async () => {
    const { pause, resume } = lifecycle();
    const handler = failingAfter(() => pause.execute({ id: scheduleId }));

    await handler.execute(delivery());

    const run = kit.store.runs.get(runId);
    expect(run).toMatchObject({ status: "retrying", attemptCount: 1 });
    expect(kit.scheduler.scheduled).toEqual([]);
    expect(kit.logger.byEvent("run.retry_held")[0]?.fields).toMatchObject({ scheduleStatus: "paused" });

    await resume.execute({ id: scheduleId });

    expect(lastHandOff()).toMatchObject({ attempt: 2, dueAt: run?.nextAttemptAt });
  });

  it("scenario 8: a retryable failure after the schedule was cancelled cancels the run (USER_CANCELLED)", async () => {
    const { cancel } = lifecycle();
    const handler = failingAfter(() => cancel.execute({ id: scheduleId }));

    await handler.execute(delivery());

    expect(kit.store.runs.get(runId)).toMatchObject({
      status: "cancelled",
      cancelReason: "USER_CANCELLED",
      attemptCount: 1,
    });
    expect(kit.store.attemptsOf(runId)).toHaveLength(1);
    expect(kit.store.schedules.get(scheduleId)?.status).toBe("cancelled");
    expect(kit.scheduler.scheduled).toEqual([]);
    expect(kit.logger.byEvent("run.cancelled_after_failure")[0]?.fields).toMatchObject({
      errorCode: "SMTP_DOWN",
    });
  });

  it("FR-021: a failed retry hand-off leaves the run retrying, logs it, and still resolves", async () => {
    kit.executor.script(Script.failRetryable());
    kit.scheduler.failNext(1);

    await expect(useCase.execute(delivery())).resolves.toBeUndefined();

    expect(kit.store.runs.get(runId)).toMatchObject({ status: "retrying", attemptCount: 1 });
    expect(kit.scheduler.scheduled).toEqual([]);
    expect(kit.logger.byEvent("schedule.handoff_failed")[0]?.fields).toMatchObject({ scheduleId });
  });
});

// ---- T066: US3, recurring schedules ----------------------------------------------------------------

describe("ExecuteRun: recurring schedules (US3)", () => {
  const CRON = { expr: "* * * * *", timezone: "Asia/Ho_Chi_Minh" } as const;
  const t = (hhmmss: string) => new Date(`2026-12-04T${hhmmss}Z`);
  /** The bases the calculator was asked about, oldest first. */
  let asked: Date[];

  const nextMinute = (after: Date) => new Date(Math.floor(after.getTime() / 60_000) * 60_000 + 60_000);

  /** Re-creates the kit (optionally with a policy) with an every-minute schedule due at 10:01. */
  async function cronKit(policy = TEST_EXECUTION_POLICY) {
    kit = createExecutionTestKit({ policy });
    useCase = new ExecuteRun(kit.deps, kit.options);
    asked = [];
    // Only this expression in this timezone is programmed: any other timezone throws.
    kit.cron.define({
      ...CRON,
      next: (after) => {
        asked.push(after);
        return nextMinute(after);
      },
    });
    ({ scheduleId, runId, dueAt } = await kit.seedSchedule({
      cron: CRON,
      firstDueAt: t("10:01:00"),
      correlationId: "corr-origin",
    }));
  }

  const runsOfSchedule = () =>
    kit.store.runsOf(scheduleId).sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  const pendingRuns = () => runsOfSchedule().filter((run) => run.status === "pending");

  beforeEach(async () => {
    await cronKit();
  });

  it("scenario 1: computes next from max(scheduledAt, now) in the schedule's timezone and hands it off", async () => {
    // 100 ms of clock skew before the planned time: the base is the planned time, not now.
    kit.clock.set(new Date(dueAt.getTime() - 100));

    await useCase.execute(delivery());

    expect(asked[0]).toEqual(dueAt);
    const [next] = pendingRuns();
    expect(next?.scheduledAt).toEqual(t("10:02:00"));
    expect(kit.scheduler.scheduled).toContainEqual(
      expect.objectContaining({ runId: next?.id, attempt: 1, dueAt: t("10:02:00") }),
    );
    expect(kit.logger.byEvent("run.next_materialized")[0]?.fields).toMatchObject({
      scheduleId,
      runId,
      nextRunId: next?.id,
      nextRunAt: "2026-12-04T10:02:00.000Z",
      trigger: "claim",
    });
    expect(kit.store.runs.get(runId)?.status).toBe("success");
    expect(kit.store.schedules.get(scheduleId)?.status).toBe("active");
  });

  it("scenario 2: delivering the 10:01 run twice creates the 10:02 run once", async () => {
    kit.clock.set(new Date(dueAt.getTime() + 40));

    await useCase.execute(delivery());
    await useCase.execute(delivery());

    expect(runsOfSchedule().map((run) => run.scheduledAt)).toEqual([t("10:01:00"), t("10:02:00")]);
    expect(kit.logger.byEvent("run.next_materialized")).toHaveLength(1);
    expect(kit.executor.calls).toHaveLength(1);
  });

  it("scenario 3: an occurrence due while another run is running is skipped, and the next one planned", async () => {
    kit.store.seedExecution(
      buildRunningRun(scheduleId, { scheduledAt: t("10:00:00"), currentAt: t("10:00:00") }),
    );
    kit.clock.set(new Date(dueAt.getTime() + 40));

    await useCase.execute(delivery());

    expect(kit.executor.calls).toHaveLength(0);
    expect(kit.store.runs.get(runId)).toMatchObject({ status: "cancelled", cancelReason: "OVERLAP_SKIPPED" });
    expect(kit.store.attemptsOf(runId)).toEqual([]);
    const [next] = pendingRuns();
    expect(next?.scheduledAt).toEqual(t("10:02:00"));
    expect(kit.logger.byEvent("run.overlap_skipped")[0]?.fields).toMatchObject({
      runId,
      nextRunId: next?.id,
      nextRunAt: "2026-12-04T10:02:00.000Z",
    });
    expect(kit.logger.byEvent("run.next_materialized")[0]?.fields).toMatchObject({ trigger: "overlap" });
  });

  it("scenario 4: a retry due while another run is running is postponed, and the same attempt handed off again", async () => {
    const running = buildRunningRun(scheduleId, { scheduledAt: t("10:00:00"), currentAt: t("10:00:30") });
    const retrying = buildRetryingRun(scheduleId, { scheduledAt: t("09:59:00"), currentAt: t("10:00:40") });
    kit.store.seedExecution(running);
    kit.store.seedExecution(retrying);
    const retryRunId = retrying.run.id;
    kit.clock.set(t("10:00:40"));

    await useCase.execute({
      runId: retryRunId,
      attempt: 2,
      dueAt: t("10:00:40"),
      correlationId: "corr-delivery",
    });

    expect(kit.executor.calls).toHaveLength(0);
    const after = kit.store.runs.get(retryRunId);
    expect(after).toMatchObject({ status: "retrying", attemptCount: 1 });
    const postponedTo = after?.nextAttemptAt;
    expect(postponedTo!.getTime()).toBeGreaterThan(t("10:00:40").getTime());
    expect(kit.scheduler.scheduled.at(-1)).toMatchObject({
      runId: retryRunId,
      attempt: 2,
      dueAt: postponedTo,
    });
    expect(kit.logger.byEvent("run.retry_postponed")[0]?.fields).toMatchObject({
      runId: retryRunId,
      postponedTo: postponedTo?.toISOString(),
      runningRunId: running.run.id,
    });
  });

  it("scenario 5: after an outage under fire_once, the late occurrence runs once and the next is after now", async () => {
    kit.clock.set(t("10:30:00"));

    await useCase.execute(delivery());

    expect(kit.executor.calls).toHaveLength(1);
    expect(kit.store.attemptsOf(runId)[0]).toMatchObject({ lagMs: 29 * 60_000 });
    expect(pendingRuns().map((run) => run.scheduledAt)).toEqual([t("10:31:00")]);
  });

  it("scenario 6: after an outage under skip, the late occurrence is MISFIRE_SKIPPED", async () => {
    await cronKit({ ...TEST_EXECUTION_POLICY, misfirePolicy: "skip" });
    kit.clock.set(t("10:30:00"));

    await useCase.execute(delivery());

    expect(kit.executor.calls).toHaveLength(0);
    expect(kit.store.runs.get(runId)).toMatchObject({ status: "cancelled", cancelReason: "MISFIRE_SKIPPED" });
    const [next] = pendingRuns();
    expect(next?.scheduledAt).toEqual(t("10:31:00"));
    expect(kit.logger.byEvent("run.misfire_skipped")[0]?.fields).toMatchObject({
      runId,
      lateByMs: 29 * 60_000,
      nextRunId: next?.id,
      nextRunAt: "2026-12-04T10:31:00.000Z",
    });
    expect(kit.logger.byEvent("run.next_materialized")[0]?.fields).toMatchObject({ trigger: "misfire" });
  });

  it("scenario 7: a retry and a first attempt racing → exactly one starts; the retry is postponed", async () => {
    const retrying = buildRetryingRun(scheduleId, { scheduledAt: t("10:00:00"), currentAt: t("10:01:00") });
    kit.store.seedExecution(retrying);
    const retryRunId = retrying.run.id;
    kit.clock.set(t("10:01:00"));
    kit.executor.script(Script.hangIgnoringSignal());

    // The first attempt (10:01 occurrence) claims while the retry is deciding: the retry's save
    // then loses on the version, reloads, sees the running occurrence, and postpones.
    const second = new ExecuteRun(kit.deps, kit.options);
    let firstAttempt: Promise<void> | undefined;
    kit.repository.beforeSave = async () => {
      if (firstAttempt) return;
      firstAttempt = second.execute(delivery({ correlationId: "corr-other" }));
      await until(() => kit.store.runs.get(runId)?.status === "running");
    };

    await useCase.execute({
      runId: retryRunId,
      attempt: 2,
      dueAt: t("10:01:00"),
      correlationId: "corr-delivery",
    });

    expect(kit.executor.calls.map((call) => call.runId)).toEqual([runId]);
    expect(kit.store.runs.get(retryRunId)).toMatchObject({ status: "retrying", attemptCount: 1 });
    expect(kit.logger.byEvent("run.retry_postponed")).toHaveLength(1);
    expect(runsOfSchedule().filter((run) => run.status === "running")).toHaveLength(1);

    kit.executor.release();
    await firstAttempt;
    expect(kit.store.runs.get(runId)?.status).toBe("success");
  });
});

describe("ExecuteRun: the executor's logger (004 T008, research R4)", () => {
  it("gives the executor a logger bound with the run's correlation fields", async () => {
    kit.executor.script(Script.succeed());

    await useCase.execute(delivery());
    const ctxLogger = kit.executor.calls[0]?.logger;
    ctxLogger?.info("task.probe", { extra: 1 });

    const [entry] = kit.logger.byEvent("task.probe");
    expect(entry?.fields).toMatchObject({
      scheduleId,
      runId,
      attempt: 1,
      engine: kit.options.engine,
      originCorrelationId: "corr-origin",
      deliveryCorrelationId: "corr-delivery",
      extra: 1,
    });
  });
});
