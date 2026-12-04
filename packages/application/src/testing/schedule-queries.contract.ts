import type { RunAttempt, ScheduleStatus, TaskRunProps } from "@sta/domain";
import type { ScheduleQueries } from "../ports/schedule-queries.js";
import type { ScheduleRepository } from "../ports/schedule-repository.js";
import { buildRunProps, buildSchedule, nextTestId, SAMPLE_PAYLOADS } from "./schedule-builders.js";
import type { TestApi } from "./test-api.js";

export interface ScheduleQueriesFixture {
  readonly queries: ScheduleQueries;
  /** Writes through the same store the queries read. */
  readonly repository: ScheduleRepository;
  /** Stores a run as given (any status), as feature 003 would leave it. */
  readonly seedRun: (run: TaskRunProps) => Promise<void>;
  readonly seedAttempt: (runId: string, attempt: RunAttempt) => Promise<void>;
  readonly setScheduleStatus: (scheduleId: string, status: ScheduleStatus) => Promise<void>;
}

export interface ScheduleQueriesHarness {
  /** Queries over an empty store. */
  readonly make: () => Promise<ScheduleQueriesFixture>;
}

const BASE = Date.parse("2026-12-01T00:00:00.000Z");
const minutes = (n: number) => new Date(BASE + n * 60_000);
const days = (n: number) => new Date(BASE + n * 86_400_000);

const attempt = (attemptNo: number, finishedAt: Date | null): RunAttempt => ({
  attemptNo,
  dueAt: days(-10),
  startedAt: days(-10),
  finishedAt,
  lagMs: 5,
  outcome: finishedAt ? "failed" : "running",
  errorCode: finishedAt ? "E_TEST" : null,
  errorMessage: null,
  correlationId: `corr-attempt-${attemptNo}`,
});

/** Behaviour every `ScheduleQueries` must share (Constitution V; research R7). */
export function describeScheduleQueriesContract(
  t: TestApi,
  label: string,
  harness: ScheduleQueriesHarness,
): void {
  t.describe(`ScheduleQueries contract: ${label}`, () => {
    t.it("answers null for an unknown schedule", async () => {
      const { queries } = await harness.make();

      t.expect(await queries.detail(nextTestId())).toBe(null);
      t.expect(await queries.runs(nextTestId(), { page: 1, pageSize: 20 })).toBe(null);
    });

    t.it("details a new one-off schedule with its pending run", async () => {
      const { queries, repository } = await harness.make();
      const { schedule, run } = buildSchedule({
        key: "k-detail",
        source: "erp",
        type: "FILE_READ",
        now: minutes(1),
        firstDueAt: days(3),
        maxAttempts: 5,
        timeoutMs: 10_000,
      });
      await repository.insert(schedule, run);

      t.expect(await queries.detail(schedule.id)).toEqual({
        id: schedule.id,
        type: "FILE_READ",
        status: "active",
        timing: { kind: "once", scheduleAt: days(3) },
        source: "erp",
        idempotencyKey: "k-detail",
        maxAttempts: 5,
        timeoutMs: 10_000,
        createdAt: minutes(1),
        updatedAt: minutes(1),
        nextRunAt: days(3),
        lastRun: null,
        payload: SAMPLE_PAYLOADS.FILE_READ,
        latestRuns: [
          {
            id: run.id,
            scheduledAt: days(3),
            nextAttemptAt: days(3),
            status: "pending",
            attemptCount: 0,
            result: null,
            lastError: null,
            cancelReason: null,
            createdAt: minutes(1),
            updatedAt: minutes(1),
          },
        ],
      });
    });

    t.it("shows a cron timing, and no next run unless active", async () => {
      const { queries, repository, setScheduleStatus } = await harness.make();
      const { schedule, run } = buildSchedule({
        cron: { expr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh" },
        now: minutes(1),
        firstDueAt: days(2),
      });
      await repository.insert(schedule, run);

      const active = await queries.detail(schedule.id);
      t.expect(active?.timing).toEqual({
        kind: "cron",
        cronExpr: "0 8 * * 1-5",
        timezone: "Asia/Ho_Chi_Minh",
      });
      t.expect(active?.nextRunAt).toEqual(days(2));

      await setScheduleStatus(schedule.id, "paused");
      t.expect((await queries.detail(schedule.id))?.nextRunAt).toBe(null);
    });

    t.it("derives the last run from the latest run that is not open", async () => {
      const { queries, repository, seedRun, seedAttempt } = await harness.make();
      const { schedule, run } = buildSchedule({ now: minutes(1), firstDueAt: days(5) });
      await repository.insert(schedule, run);

      const older = buildRunProps(schedule.id, days(1), "success");
      const cancelled = buildRunProps(schedule.id, days(2), "cancelled", { updatedAt: days(2.5) });
      await seedRun(older);
      await seedRun(cancelled);
      await seedAttempt(older.id, attempt(1, days(1.1)));

      t.expect((await queries.detail(schedule.id))?.lastRun).toEqual({
        id: cancelled.id,
        status: "cancelled",
        scheduledAt: days(2),
        finishedAt: days(2.5),
      });

      const failed = buildRunProps(schedule.id, days(3), "failed", { attemptCount: 2 });
      await seedRun(failed);
      await seedAttempt(failed.id, attempt(1, days(3.1)));
      await seedAttempt(failed.id, attempt(2, days(3.2)));

      t.expect((await queries.detail(schedule.id))?.lastRun).toEqual({
        id: failed.id,
        status: "failed",
        scheduledAt: days(3),
        finishedAt: days(3.2),
      });
    });

    t.it("shows at most the 5 latest runs, most recent planned time first", async () => {
      const { queries, repository, seedRun } = await harness.make();
      const { schedule, run } = buildSchedule({ now: minutes(1), firstDueAt: days(9) });
      await repository.insert(schedule, run);
      for (let day = 1; day <= 6; day += 1) await seedRun(buildRunProps(schedule.id, days(day), "success"));

      const detail = await queries.detail(schedule.id);
      t.expect(detail?.latestRuns.map((r) => r.scheduledAt.toISOString())).toEqual(
        [days(9), days(6), days(5), days(4), days(3)].map((d) => d.toISOString()),
      );
    });

    t.it("pages a schedule's runs with their attempts in order", async () => {
      const { queries, repository, seedRun, seedAttempt } = await harness.make();
      const { schedule, run } = buildSchedule({ now: minutes(1), firstDueAt: days(9) });
      await repository.insert(schedule, run);
      const failed = buildRunProps(schedule.id, days(4), "failed", { attemptCount: 2 });
      await seedRun(buildRunProps(schedule.id, days(2), "success"));
      await seedRun(failed);
      await seedAttempt(failed.id, attempt(2, days(4.2)));
      await seedAttempt(failed.id, attempt(1, days(4.1)));

      const first = await queries.runs(schedule.id, { page: 1, pageSize: 2 });
      t.expect(first?.total).toBe(3);
      t.expect(first?.items.map((r) => r.id)).toEqual([run.id, failed.id]);
      t.expect(first?.items[0]?.attempts).toEqual([]);
      t.expect(first?.items[1]?.attempts.map((a) => a.attemptNo)).toEqual([1, 2]);
      t.expect(first?.items[1]?.attempts[0]).toEqual({
        attemptNo: 1,
        dueAt: days(-10),
        startedAt: days(-10),
        finishedAt: days(4.1),
        lagMs: 5,
        outcome: "failed",
        errorCode: "E_TEST",
        correlationId: "corr-attempt-1",
      });

      const last = await queries.runs(schedule.id, { page: 2, pageSize: 2 });
      t.expect(last?.items).toHaveLength(1);
      const past = await queries.runs(schedule.id, { page: 9, pageSize: 2 });
      t.expect(past?.items).toEqual([]);
      t.expect(past?.total).toBe(3);
    });

    t.it("lists newest first by default, page by page, with the total", async () => {
      const { queries, repository } = await harness.make();
      const ids: string[] = [];
      for (let i = 1; i <= 5; i += 1) {
        const { schedule, run } = buildSchedule({ now: minutes(i), firstDueAt: days(10 + i) });
        await repository.insert(schedule, run);
        ids.push(schedule.id);
      }

      const page2 = await queries.list({}, "-createdAt", { page: 2, pageSize: 2 });
      t.expect(page2.total).toBe(5);
      t.expect(page2.items.map((s) => s.id)).toEqual([ids[2], ids[1]]);
      t.expect(Object.keys(page2.items[0] ?? {}).includes("payload")).toBe(false);

      const oldest = await queries.list({}, "createdAt", { page: 1, pageSize: 1 });
      t.expect(oldest.items.map((s) => s.id)).toEqual([ids[0]]);

      const past = await queries.list({}, "-createdAt", { page: 50, pageSize: 20 });
      t.expect(past.items).toEqual([]);
      t.expect(past.total).toBe(5);
    });

    t.it("combines status, type, source and last-run-status filters", async () => {
      const { queries, repository, setScheduleStatus, seedRun } = await harness.make();
      const make = async (
        n: number,
        type: "EMAIL" | "FILE_READ",
        source: string | null,
        status: ScheduleStatus,
      ) => {
        const { schedule, run } = buildSchedule({ type, source, now: minutes(n), firstDueAt: days(20 + n) });
        await repository.insert(schedule, run);
        if (status !== "active") await setScheduleStatus(schedule.id, status);
        return schedule.id;
      };
      const pausedErpEmail = await make(1, "EMAIL", "erp", "paused");
      await make(2, "EMAIL", "crm", "paused");
      const activeErpEmail = await make(3, "EMAIL", "erp", "active");
      await make(4, "FILE_READ", "erp", "paused");
      await make(5, "EMAIL", null, "paused");
      await seedRun(buildRunProps(activeErpEmail, days(1), "failed"));

      const byAll = await queries.list({ status: "paused", type: "EMAIL", source: "erp" }, "-createdAt", {
        page: 1,
        pageSize: 20,
      });
      t.expect(byAll.items.map((s) => s.id)).toEqual([pausedErpEmail]);
      t.expect(byAll.total).toBe(1);

      const bySource = await queries.list({ source: "erp" }, "-createdAt", { page: 1, pageSize: 20 });
      t.expect(bySource.total).toBe(3);

      const byLastRun = await queries.list({ lastRunStatus: "failed" }, "-createdAt", {
        page: 1,
        pageSize: 20,
      });
      t.expect(byLastRun.items.map((s) => s.id)).toEqual([activeErpEmail]);
      t.expect(byLastRun.items[0]?.lastRun?.status).toBe("failed");
    });

    t.it("sorts by next run time with schedules without one last, both ways", async () => {
      const { queries, repository, setScheduleStatus } = await harness.make();
      const insert = async (n: number, due: Date) => {
        const { schedule, run } = buildSchedule({ now: minutes(n), firstDueAt: due });
        await repository.insert(schedule, run);
        return schedule.id;
      };
      const late = await insert(1, days(30));
      const soon = await insert(2, days(10));
      const paused = await insert(3, days(5));
      const middle = await insert(4, days(20));
      await setScheduleStatus(paused, "paused");

      const ascending = await queries.list({}, "nextRunAt", { page: 1, pageSize: 20 });
      t.expect(ascending.items.map((s) => s.id)).toEqual([soon, middle, late, paused]);

      const descending = await queries.list({}, "-nextRunAt", { page: 1, pageSize: 20 });
      t.expect(descending.items.map((s) => s.id)).toEqual([late, middle, soon, paused]);
    });
  });
}
