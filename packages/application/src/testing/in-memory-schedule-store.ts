import {
  isOpenRunStatus,
  Schedule,
  TaskRun,
  type AttemptRecord,
  type RunAttempt,
  type ScheduleChange,
  type ScheduleProps,
  type ScheduleStatus,
  type TaskRunProps,
} from "@sta/domain";
import type {
  PageRequest,
  PageResult,
  ScheduleFilter,
  ScheduleQueries,
  ScheduleSort,
} from "../ports/schedule-queries.js";
import {
  ConcurrentModificationError,
  IdempotencyKeyTakenError,
  type SaveResult,
  type ScheduleRepository,
} from "../ports/schedule-repository.js";
import type {
  AttemptView,
  LastRunView,
  RunSummary,
  RunView,
  ScheduleDetail,
  ScheduleSummary,
} from "../read-models/schedule-views.js";
import type { SeededExecution } from "./execution-builders.js";
import { nextTestId } from "./schedule-builders.js";

const isLive = (run: TaskRunProps) => isOpenRunStatus(run.status) || run.status === "running";

/** The rows both in-memory adapters share, like the PostgreSQL tables. */
export class InMemoryScheduleStore {
  readonly schedules = new Map<string, ScheduleProps>();
  readonly runs = new Map<string, TaskRunProps>();
  readonly attempts = new Map<string, AttemptRecord[]>();

  runsOf(scheduleId: string): TaskRunProps[] {
    return [...this.runs.values()].filter((run) => run.scheduleId === scheduleId);
  }

  /** Stores a run as given, bypassing the aggregate (test seeding). */
  seedRun(run: TaskRunProps): void {
    const clash = this.runsOf(run.scheduleId).some(
      (other) => other.id !== run.id && other.scheduledAt.getTime() === run.scheduledAt.getTime(),
    );
    if (clash) throw new Error("UNIQUE (schedule_id, scheduled_at) violated");
    this.runs.set(run.id, { ...run });
  }

  /** Stores a read-side attempt (002 shape) under a fresh id. */
  seedAttempt(runId: string, attempt: RunAttempt): void {
    this.attempts.set(runId, [...(this.attempts.get(runId) ?? []), { id: nextTestId(), runId, ...attempt }]);
  }

  /** Stores a run with its attempt rows as given (003 execution builders). */
  seedExecution(execution: SeededExecution): void {
    this.seedRun(execution.run);
    for (const attempt of execution.attempts) {
      this.attempts.set(attempt.runId, [...(this.attempts.get(attempt.runId) ?? []), { ...attempt }]);
    }
  }

  attemptsOf(runId: string): AttemptRecord[] {
    return [...(this.attempts.get(runId) ?? [])].sort((a, b) => a.attemptNo - b.attemptNo);
  }

  setScheduleStatus(scheduleId: string, status: ScheduleStatus): void {
    const schedule = this.schedules.get(scheduleId);
    if (schedule) this.schedules.set(scheduleId, { ...schedule, status });
  }

  /** Changes a run's status directly and bumps its version, as a concurrent worker write would. */
  setRunStatus(runId: string, status: TaskRunProps["status"]): void {
    const run = this.runs.get(runId);
    if (run) this.runs.set(runId, { ...run, status, version: run.version + 1 });
  }
}

type SaveHook = (schedule: Schedule, change: ScheduleChange, expectedVersion: number) => Promise<void> | void;

/** `ScheduleRepository` over an `InMemoryScheduleStore`; same guarantees as the Prisma adapter. */
export class InMemoryScheduleRepository implements ScheduleRepository {
  /** Runs at the start of `insert`, before the key check: lets a test win the key race first. */
  beforeInsert: ((schedule: Schedule) => Promise<void> | void) | undefined;
  /** Runs at the start of `save`, before any check: lets a test make a concurrent write first. */
  beforeSave: SaveHook | undefined;

  constructor(readonly store: InMemoryScheduleStore = new InMemoryScheduleStore()) {}

  async insert(schedule: Schedule, firstRun: TaskRun): Promise<void> {
    await this.beforeInsert?.(schedule);
    const key = schedule.idempotency?.key;
    if (key !== undefined && [...this.store.schedules.values()].some((s) => s.idempotency?.key === key)) {
      throw new IdempotencyKeyTakenError(key);
    }
    this.store.schedules.set(schedule.id, schedule.snapshot());
    this.store.runs.set(firstRun.id, firstRun.snapshot());
  }

  findById(id: string): Promise<Schedule | null> {
    const props = this.store.schedules.get(id);
    return Promise.resolve(props ? this.#aggregate(props) : null);
  }

  findByIdempotencyKey(key: string): Promise<Schedule | null> {
    const props = [...this.store.schedules.values()].find((s) => s.idempotency?.key === key);
    return Promise.resolve(props ? this.#aggregate(props) : null);
  }

  findByRunId(runId: string): Promise<Schedule | null> {
    const run = this.store.runs.get(runId);
    const props = run ? this.store.schedules.get(run.scheduleId) : undefined;
    return Promise.resolve(props ? this.#aggregate(props) : null);
  }

  /** One transaction: everything is checked on a copy, then committed at once (data-model §3.3). */
  async save(schedule: Schedule, change: ScheduleChange, expectedVersion: number): Promise<SaveResult> {
    await this.beforeSave?.(schedule, change, expectedVersion);
    const stored = this.store.schedules.get(schedule.id);
    if (!stored || stored.version !== expectedVersion) throw new ConcurrentModificationError(schedule.id);

    const runs = new Map(this.store.runs);
    const skippedRunIds: string[] = [];
    for (const run of change.updatedRuns) {
      const current = runs.get(run.id);
      if (current?.version !== run.loadedVersion) skippedRunIds.push(run.id);
      else runs.set(run.id, run.snapshot());
    }
    for (const run of change.newRuns) {
      const clash = [...runs.values()].some(
        (other) =>
          other.scheduleId === schedule.id && other.scheduledAt.getTime() === run.scheduledAt.getTime(),
      );
      if (clash) throw new Error("UNIQUE (schedule_id, scheduled_at) violated");
      runs.set(run.id, run.snapshot());
    }
    const ofSchedule = [...runs.values()].filter((run) => run.scheduleId === schedule.id);
    if (ofSchedule.filter((run) => run.status === "running").length > 1) {
      throw new Error("task_runs_one_running_per_schedule violated");
    }
    if (ofSchedule.filter((run) => run.status === "pending").length > 1) {
      throw new Error("task_runs_one_pending_per_schedule violated");
    }

    const attempts = new Map([...this.store.attempts].map(([runId, list]) => [runId, [...list]]));
    for (const attempt of change.newAttempts ?? []) {
      const list = attempts.get(attempt.runId) ?? [];
      if (list.some((a) => a.attemptNo === attempt.attemptNo)) {
        throw new Error("UNIQUE (run_id, attempt_no) violated");
      }
      attempts.set(attempt.runId, [...list, { ...attempt }]);
    }
    for (const attempt of change.finishedAttempts ?? []) {
      const list = attempts.get(attempt.runId) ?? [];
      attempts.set(
        attempt.runId,
        list.map((a) => (a.id === attempt.id ? { ...attempt } : a)),
      );
    }

    this.store.schedules.set(schedule.id, schedule.snapshot());
    this.store.runs.clear();
    for (const [id, run] of runs) this.store.runs.set(id, run);
    this.store.attempts.clear();
    for (const [runId, list] of attempts) this.store.attempts.set(runId, list);
    return { skippedRunIds };
  }

  #aggregate(props: ScheduleProps): Schedule {
    const live = this.store
      .runsOf(props.id)
      .filter(isLive)
      .map((run) => TaskRun.rehydrate(run));
    return Schedule.rehydrate(props, live);
  }
}

const byPlannedDesc = (a: TaskRunProps, b: TaskRunProps) =>
  b.scheduledAt.getTime() - a.scheduledAt.getTime() || (b.id < a.id ? -1 : b.id > a.id ? 1 : 0);

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `ScheduleQueries` over an `InMemoryScheduleStore`, deriving fields exactly as the SQL does. */
export class InMemoryScheduleQueries implements ScheduleQueries {
  constructor(readonly store: InMemoryScheduleStore) {}

  list(filter: ScheduleFilter, sort: ScheduleSort, page: PageRequest): Promise<PageResult<ScheduleSummary>> {
    const matching = [...this.store.schedules.values()]
      .map((props) => this.#summary(props))
      .filter(
        (s) =>
          (filter.status === undefined || s.status === filter.status) &&
          (filter.type === undefined || s.type === filter.type) &&
          (filter.source === undefined || s.source === filter.source) &&
          (filter.lastRunStatus === undefined || s.lastRun?.status === filter.lastRunStatus),
      );
    const descending = sort.startsWith("-");
    const field = descending ? sort.slice(1) : sort;
    const direction = descending ? -1 : 1;
    matching.sort((a, b) => {
      if (field === "nextRunAt") {
        if (a.nextRunAt === null || b.nextRunAt === null) {
          if (a.nextRunAt === b.nextRunAt) return direction * byId(a.id, b.id);
          return a.nextRunAt === null ? 1 : -1;
        }
        const diff = a.nextRunAt.getTime() - b.nextRunAt.getTime();
        return direction * (diff || byId(a.id, b.id));
      }
      return direction * (a.createdAt.getTime() - b.createdAt.getTime() || byId(a.id, b.id));
    });
    const start = (page.page - 1) * page.pageSize;
    return Promise.resolve({ items: matching.slice(start, start + page.pageSize), total: matching.length });
  }

  detail(id: string): Promise<ScheduleDetail | null> {
    const props = this.store.schedules.get(id);
    if (!props) return Promise.resolve(null);
    const latestRuns = this.store
      .runsOf(id)
      .sort(byPlannedDesc)
      .slice(0, 5)
      .map((run) => this.#runSummary(run));
    return Promise.resolve({ ...this.#summary(props), payload: props.payload.value, latestRuns });
  }

  runs(scheduleId: string, page: PageRequest): Promise<PageResult<RunView> | null> {
    if (!this.store.schedules.has(scheduleId)) return Promise.resolve(null);
    const all = this.store.runsOf(scheduleId).sort(byPlannedDesc);
    const start = (page.page - 1) * page.pageSize;
    const items = all.slice(start, start + page.pageSize).map((run) => ({
      ...this.#runSummary(run),
      attempts: this.#attempts(run.id),
    }));
    return Promise.resolve({ items, total: all.length });
  }

  #summary(props: ScheduleProps): ScheduleSummary {
    const runs = this.store.runsOf(props.id);
    const nextTimes = runs
      .filter((run) => isOpenRunStatus(run.status) && run.nextAttemptAt !== null)
      .map((run) => run.nextAttemptAt?.getTime() ?? Infinity);
    const nextRunAt =
      props.status === "active" && nextTimes.length > 0 ? new Date(Math.min(...nextTimes)) : null;
    const last = runs.filter((run) => !isOpenRunStatus(run.status)).sort(byPlannedDesc)[0];
    return {
      id: props.id,
      type: props.payload.type,
      status: props.status,
      timing:
        props.timing.kind === "once"
          ? { kind: "once", scheduleAt: props.timing.at }
          : { kind: "cron", cronExpr: props.timing.expr, timezone: props.timing.timezone },
      source: props.source,
      idempotencyKey: props.idempotency?.key ?? null,
      maxAttempts: props.settings.maxAttempts,
      timeoutMs: props.settings.timeoutMs,
      createdAt: props.createdAt,
      updatedAt: props.updatedAt,
      nextRunAt,
      lastRun: last ? this.#lastRun(last) : null,
    };
  }

  #lastRun(run: TaskRunProps): LastRunView {
    const finished = this.#attempts(run.id).at(-1)?.finishedAt ?? null;
    return {
      id: run.id,
      status: run.status,
      scheduledAt: run.scheduledAt,
      finishedAt: finished ?? (run.status === "cancelled" ? run.updatedAt : null),
    };
  }

  #runSummary(run: TaskRunProps): RunSummary {
    return {
      id: run.id,
      scheduledAt: run.scheduledAt,
      nextAttemptAt: run.nextAttemptAt,
      status: run.status,
      attemptCount: run.attemptCount,
      result: run.result,
      lastError: run.lastError,
      cancelReason: run.cancelReason,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
    };
  }

  #attempts(runId: string): AttemptView[] {
    return this.store.attemptsOf(runId).map((a) => ({
      attemptNo: a.attemptNo,
      dueAt: a.dueAt,
      startedAt: a.startedAt,
      finishedAt: a.finishedAt,
      lagMs: a.lagMs,
      outcome: a.outcome,
      errorCode: a.errorCode,
      correlationId: a.correlationId,
    }));
  }
}
