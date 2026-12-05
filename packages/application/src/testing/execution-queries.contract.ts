import { Schedule, TaskRun, type ScheduleStatus } from "@sta/domain";
import type { ExecutionQueries } from "../ports/execution-queries.js";
import { buildRetryingRun, buildRunningRun, type SeededExecution } from "./execution-builders.js";
import { buildSchedule, nextTestId } from "./schedule-builders.js";
import type { TestApi } from "./test-api.js";

export interface ExecutionQueriesFixture {
  readonly queries: ExecutionQueries;
  /** Stores the schedule row only (no runs), exactly as given. */
  readonly addSchedule: (schedule: Schedule) => Promise<void>;
  /** Stores a run and its attempt rows exactly as given, for a schedule already added. */
  readonly addRun: (execution: SeededExecution) => Promise<void>;
}

export interface ExecutionQueriesHarness {
  /** Queries over an empty store. */
  readonly make: () => Promise<ExecutionQueriesFixture>;
}

const t = (hhmmss: string) => new Date(`2026-12-04T${hhmmss}Z`);
const NOW = t("10:00:00");
const EVERY_MINUTE = { expr: "* * * * *", timezone: "UTC" } as const;

interface ScheduleSeed {
  readonly status?: ScheduleStatus;
  readonly cron?: boolean;
  readonly timeoutMs?: number;
  readonly correlationId?: string;
}

/**
 * Obligations of `ExecutionQueries` (003 data-model §2.2): the candidates resync hands off,
 * the stalled runs recovery finds, and the recurring schedules repair fixes. Imports nothing from
 * vitest; run against the in-memory and Prisma adapters.
 */
export function describeExecutionQueriesContract(
  t_: TestApi,
  label: string,
  harness: ExecutionQueriesHarness,
): void {
  let fixture: ExecutionQueriesFixture;

  /** Adds a schedule row with the given status, and no runs. */
  async function schedule(seed: ScheduleSeed = {}): Promise<string> {
    const { schedule: built } = buildSchedule({
      now: t("08:00:00"),
      firstDueAt: t("08:30:00"),
      ...(seed.cron ? { cron: EVERY_MINUTE } : {}),
      timeoutMs: seed.timeoutMs ?? 15_000,
      correlationId: seed.correlationId ?? "corr-origin",
    });
    await fixture.addSchedule(
      Schedule.rehydrate({ ...built.snapshot(), status: seed.status ?? "active" }, []),
    );
    return built.id;
  }

  async function pending(scheduleId: string, at: Date): Promise<string> {
    const run = TaskRun.plan({ id: nextTestId(), scheduleId, scheduledAt: at, now: t("08:00:00") });
    await fixture.addRun({ run: run.snapshot(), attempts: [] });
    return run.id;
  }

  async function retrying(scheduleId: string, retryAt: Date, failedAttempts = 1): Promise<string> {
    const seeded = buildRetryingRun(scheduleId, {
      scheduledAt: new Date(retryAt.getTime() - 60_000),
      currentAt: retryAt,
      failedAttempts,
    });
    await fixture.addRun(seeded);
    return seeded.run.id;
  }

  async function running(scheduleId: string, startedAt: Date, attemptNo = 1): Promise<string> {
    const seeded = buildRunningRun(scheduleId, {
      scheduledAt: new Date(startedAt.getTime() - (attemptNo - 1) * 1000 - 120_000),
      currentAt: startedAt,
      attemptNo,
    });
    await fixture.addRun(seeded);
    return seeded.run.id;
  }

  const byId = (ids: readonly string[]) => [...ids].sort();

  t_.describe(`ExecutionQueries contract: ${label}`, () => {
    // ---- findDueForHandOff --------------------------------------------------------------------

    t_.it(
      "findDueForHandOff: open runs of active schedules due by `until`, with attempt, due time and origin",
      async () => {
        fixture = await harness.make();
        const a = await schedule({ correlationId: "corr-a" });
        const first = await pending(a, t("10:01:00"));
        const b = await schedule({ correlationId: "corr-b", cron: true });
        const retry = await retrying(b, t("10:02:00"), 2);

        const found = await fixture.queries.findDueForHandOff(t("10:05:00"), null, 100);

        t_.expect(found.map((c) => c.runId)).toEqual(byId([first, retry]));
        t_.expect(found.find((c) => c.runId === first)).toEqual({
          scheduleId: a,
          runId: first,
          attempt: 1,
          dueAt: t("10:01:00"),
          originCorrelationId: "corr-a",
        });
        t_.expect(found.find((c) => c.runId === retry)).toEqual({
          scheduleId: b,
          runId: retry,
          attempt: 3,
          dueAt: t("10:02:00"),
          originCorrelationId: "corr-b",
        });
      },
    );

    t_.it(
      "findDueForHandOff: leaves out later runs, live non-open runs, and runs of inactive schedules",
      async () => {
        fixture = await harness.make();
        const active = await schedule({ cron: true });
        await pending(active, t("10:06:00")); // after `until`
        await running(active, t("09:59:00")); // not open
        const paused = await schedule({ status: "paused" });
        await pending(paused, t("10:01:00"));
        const cancelled = await schedule({ status: "cancelled", cron: true });
        await retrying(cancelled, t("10:01:00"));
        const completed = await schedule({ status: "completed" });
        await pending(completed, t("10:01:00"));
        const due = await pending(await schedule(), t("10:05:00")); // exactly at `until`: included

        const found = await fixture.queries.findDueForHandOff(t("10:05:00"), null, 100);

        t_.expect(found.map((c) => c.runId)).toEqual([due]);
      },
    );

    t_.it(
      "findDueForHandOff: pages by run id with `afterRunId` and `limit`, covering every run once",
      async () => {
        fixture = await harness.make();
        const ids: string[] = [];
        for (let i = 0; i < 7; i += 1) ids.push(await pending(await schedule(), t("09:00:00")));

        const seen: string[] = [];
        let after: string | null = null;
        for (;;) {
          const page = await fixture.queries.findDueForHandOff(NOW, after, 3);
          t_.expect(page.length).toBeLessThanOrEqual(3);
          if (page.length === 0) break;
          seen.push(...page.map((c) => c.runId));
          after = page.at(-1)?.runId ?? null;
        }

        t_.expect(seen).toEqual(byId(ids));
      },
    );

    // ---- findStalled --------------------------------------------------------------------------

    t_.it(
      "findStalled: running runs whose current attempt started before now − (timeout + grace)",
      async () => {
        fixture = await harness.make();
        const short = await schedule({ timeoutMs: 10_000, cron: true });
        const long = await schedule({ timeoutMs: 120_000, cron: true });
        // grace 5 s → thresholds: short 15 s, long 125 s before NOW.
        const stalled = await running(short, new Date(NOW.getTime() - 16_000));
        await running(long, new Date(NOW.getTime() - 16_000)); // within its own timeout

        const found = await fixture.queries.findStalled(NOW, 5000, 100);

        t_.expect(found).toHaveLength(1);
        t_.expect(found[0]?.scheduleId).toBe(short);
        t_.expect(found[0]?.attempt).toMatchObject({
          runId: stalled,
          attemptNo: 1,
          outcome: "running",
          startedAt: new Date(NOW.getTime() - 16_000),
        });
      },
    );

    t_.it("findStalled: judges only the current attempt, not earlier ones", async () => {
      fixture = await harness.make();
      const s = await schedule({ timeoutMs: 10_000, cron: true });
      // Attempt 1 started long ago and failed; attempt 2 started 2 s ago.
      await running(s, new Date(NOW.getTime() - 2000), 2);

      t_.expect(await fixture.queries.findStalled(NOW, 5000, 100)).toEqual([]);
    });

    t_.it("findStalled: honours `limit`", async () => {
      fixture = await harness.make();
      for (let i = 0; i < 3; i += 1) {
        await running(await schedule({ timeoutMs: 1000, cron: true }), new Date(NOW.getTime() - 60_000));
      }

      t_.expect(await fixture.queries.findStalled(NOW, 1000, 2)).toHaveLength(2);
    });

    // ---- findActiveCronWithoutPending -------------------------------------------------------------

    t_.it("findActiveCronWithoutPending: active recurring schedules with no pending run only", async () => {
      fixture = await harness.make();
      const missing = await schedule({ cron: true });
      await running(missing, t("09:59:00"));
      const empty = await schedule({ cron: true });
      const fine = await schedule({ cron: true });
      await pending(fine, t("10:01:00"));
      const onlyRetrying = await schedule({ cron: true });
      await retrying(onlyRetrying, t("10:01:00"));
      const oneOff = await schedule();
      await running(oneOff, t("09:59:00"));
      await schedule({ cron: true, status: "paused" });
      await schedule({ cron: true, status: "cancelled" });

      const found = await fixture.queries.findActiveCronWithoutPending(100);

      t_.expect(byId(found)).toEqual(byId([missing, empty, onlyRetrying]));
    });

    t_.it("findActiveCronWithoutPending: honours `limit`", async () => {
      fixture = await harness.make();
      for (let i = 0; i < 3; i += 1) await schedule({ cron: true });

      t_.expect(await fixture.queries.findActiveCronWithoutPending(2)).toHaveLength(2);
    });
  });
}
