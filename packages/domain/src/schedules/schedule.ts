import {
  InvalidCronExpressionError,
  InvalidStateTransitionError,
  ScheduleInPastError,
  type LifecycleAction,
} from "./errors.js";
import type { ExecutionSettings } from "./execution-settings.js";
import type { IdempotencyKey, RequestFingerprint, SourceName } from "./idempotency.js";
import type { TaskPayload } from "./payloads/task-payload.js";
import { TaskRun } from "./task-run.js";
import type { ScheduleStatus, TaskType } from "./task-type.js";
import type { Timing } from "./timing.js";

export interface ScheduleIdempotency {
  readonly key: IdempotencyKey;
  readonly fingerprint: RequestFingerprint;
}

export interface ScheduleProps {
  readonly id: string;
  readonly payload: TaskPayload;
  readonly timing: Timing;
  readonly status: ScheduleStatus;
  readonly settings: ExecutionSettings;
  readonly idempotency: ScheduleIdempotency | null;
  readonly source: SourceName | null;
  readonly originCorrelationId: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly version: number;
}

/**
 * What a decision changed, for the repository and the scheduler hand-off (data-model §1.2).
 * `updatedRuns` and `newRuns` are persisted in one transaction; `toHandOff` and `toWithdraw` are
 * sent to the `SchedulerPort` only after that transaction commits.
 */
export interface ScheduleChange {
  readonly updatedRuns: readonly TaskRun[];
  readonly newRuns: readonly TaskRun[];
  readonly toHandOff: readonly TaskRun[];
  readonly toWithdraw: readonly TaskRun[];
}

export interface CreateScheduleInput {
  readonly id: string;
  readonly runId: string;
  readonly payload: TaskPayload;
  readonly timing: Timing;
  readonly settings: ExecutionSettings;
  readonly idempotency: ScheduleIdempotency | null;
  readonly source: SourceName | null;
  readonly originCorrelationId: string;
  /** The one-off time, or the first cron occurrence strictly after `now`. */
  readonly firstDueAt: Date;
  readonly now: Date;
}

/**
 * The definition of a task and when it happens; the aggregate root of its open runs
 * (`pending`/`retrying`). Every method takes `now`; the domain never reads the clock.
 */
export class Schedule {
  protected constructor(
    protected state: ScheduleProps,
    protected runs: TaskRun[],
  ) {}

  static create(input: CreateScheduleInput): { schedule: Schedule; change: ScheduleChange } {
    if (input.firstDueAt.getTime() <= input.now.getTime()) throw new ScheduleInPastError(input.now);
    const run = TaskRun.plan({
      id: input.runId,
      scheduleId: input.id,
      scheduledAt: input.firstDueAt,
      now: input.now,
    });
    const schedule = new Schedule(
      {
        id: input.id,
        payload: input.payload,
        timing: input.timing,
        status: "active",
        settings: input.settings,
        idempotency: input.idempotency,
        source: input.source,
        originCorrelationId: input.originCorrelationId,
        createdAt: input.now,
        updatedAt: input.now,
        version: 0,
      },
      [run],
    );
    return { schedule, change: { updatedRuns: [], newRuns: [run], toHandOff: [run], toWithdraw: [] } };
  }

  /** Rebuilds a stored schedule with its open runs. Accepts every status, including `completed`. */
  static rehydrate(props: ScheduleProps, openRuns: readonly TaskRun[]): Schedule {
    return new Schedule(
      { ...props },
      openRuns.filter((run) => run.isOpen),
    );
  }

  get id(): string {
    return this.state.id;
  }
  get type(): TaskType {
    return this.state.payload.type;
  }
  get status(): ScheduleStatus {
    return this.state.status;
  }
  get timing(): Timing {
    return this.state.timing;
  }
  get idempotency(): ScheduleIdempotency | null {
    return this.state.idempotency;
  }
  get source(): SourceName | null {
    return this.state.source;
  }
  get originCorrelationId(): string {
    return this.state.originCorrelationId;
  }
  get version(): number {
    return this.state.version;
  }
  get openRuns(): readonly TaskRun[] {
    return this.runs;
  }

  snapshot(): ScheduleProps {
    return { ...this.state };
  }

  // ---- lifecycle (FR-030–FR-034; research R8) ---------------------------------------------------

  /** `active` → `paused`. Runs are held unchanged and withdrawn from the scheduler (FR-031). */
  pause(now: Date): ScheduleChange {
    this.allow("pause", ["active"]);
    this.transition("paused", now);
    return { updatedRuns: [], newRuns: [], toHandOff: [], toWithdraw: [...this.runs] };
  }

  /**
   * `paused` → `active`, handling each held run against `now` (FR-032):
   * - due in the future: unchanged, handed off again at its time;
   * - one-off, late: due now, planned time unchanged;
   * - cron `retrying`, late: due now;
   * - cron `pending`, late: cancelled with `PAUSED`, and one new run at `next.at` (the first
   *   occurrence strictly after `now`), so a long pause never leaves a backlog.
   * `next` is needed only in the last case.
   */
  resume(now: Date, next?: { readonly at: Date; readonly runId: string }): ScheduleChange {
    this.allow("resume", ["paused"]);
    const updatedRuns: TaskRun[] = [];
    const newRuns: TaskRun[] = [];
    const toHandOff: TaskRun[] = [];
    const toWithdraw: TaskRun[] = [];
    const stillOpen: TaskRun[] = [];

    for (const run of this.runs) {
      const due = run.nextAttemptAt ?? run.scheduledAt;
      if (due.getTime() > now.getTime()) {
        toHandOff.push(run);
        stillOpen.push(run);
      } else if (this.state.timing.kind === "once" || run.status === "retrying") {
        run.dueNow(now);
        updatedRuns.push(run);
        toHandOff.push(run);
        stillOpen.push(run);
      } else {
        run.cancel("PAUSED", now);
        updatedRuns.push(run);
        toWithdraw.push(run);
        if (newRuns.length === 0) {
          // Unreachable for a schedule that was valid at creation: its cron fires forever.
          if (!next || next.at.getTime() <= now.getTime())
            throw new InvalidCronExpressionError("no future occurrence");
          const fresh = TaskRun.plan({
            id: next.runId,
            scheduleId: this.state.id,
            scheduledAt: next.at,
            now,
          });
          newRuns.push(fresh);
          toHandOff.push(fresh);
          stillOpen.push(fresh);
        }
      }
    }

    this.transition("active", now);
    this.runs = stillOpen;
    return { updatedRuns, newRuns, toHandOff, toWithdraw };
  }

  /**
   * `active` or `paused` → `cancelled`. Every open run is cancelled with `USER_CANCELLED` and
   * withdrawn (FR-033). A run that is executing is not open, so it is left to finish.
   */
  cancel(now: Date): ScheduleChange {
    this.allow("cancel", ["active", "paused"]);
    const cancelled = [...this.runs];
    for (const run of cancelled) run.cancel("USER_CANCELLED", now);
    this.transition("cancelled", now);
    this.runs = [];
    return { updatedRuns: cancelled, newRuns: [], toHandOff: [], toWithdraw: cancelled };
  }

  /** Any other action/status pair changes nothing and is refused (FR-034). */
  private allow(action: LifecycleAction, from: readonly ScheduleStatus[]): void {
    if (!from.includes(this.state.status)) throw new InvalidStateTransitionError(this.state.status, action);
  }

  private transition(status: ScheduleStatus, now: Date): void {
    this.state = { ...this.state, status, updatedAt: now, version: this.state.version + 1 };
  }
}
