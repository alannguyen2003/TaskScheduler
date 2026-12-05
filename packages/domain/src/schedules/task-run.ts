import type { JsonValue } from "../shared/canonical-json.js";
import { InvalidStateTransitionError, type LifecycleAction } from "./errors.js";
import { isOpenRunStatus, type CancelReason, type RunStatus } from "./task-type.js";

export interface RunError {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
}

export interface TaskRunProps {
  readonly id: string;
  readonly scheduleId: string;
  /** The planned occurrence; never changes. Unique per schedule (Constitution III). */
  readonly scheduledAt: Date;
  /** When the next attempt is due: set while the run is open, null once it is terminal. */
  readonly nextAttemptAt: Date | null;
  readonly status: RunStatus;
  readonly attemptCount: number;
  readonly result: JsonValue | null;
  readonly lastError: RunError | null;
  /** Non-null if and only if `status` is `cancelled`. */
  readonly cancelReason: CancelReason | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly version: number;
}

/**
 * One planned execution of a schedule (002 data-model §1.3, 003 data-model §1.1).
 * Lifecycle commands (002) act on open runs; execution (003) moves runs through `running`.
 */
export class TaskRun {
  private constructor(
    private state: TaskRunProps,
    /** The version when planned or loaded; the repository guards the run write with it (003 R3). */
    private readonly versionAtLoad: number = state.version,
  ) {}

  static plan(input: { id: string; scheduleId: string; scheduledAt: Date; now: Date }): TaskRun {
    return new TaskRun({
      id: input.id,
      scheduleId: input.scheduleId,
      scheduledAt: input.scheduledAt,
      nextAttemptAt: input.scheduledAt,
      status: "pending",
      attemptCount: 0,
      result: null,
      lastError: null,
      cancelReason: null,
      createdAt: input.now,
      updatedAt: input.now,
      version: 0,
    });
  }

  static rehydrate(props: TaskRunProps): TaskRun {
    return new TaskRun({ ...props });
  }

  get id(): string {
    return this.state.id;
  }
  get scheduleId(): string {
    return this.state.scheduleId;
  }
  get scheduledAt(): Date {
    return this.state.scheduledAt;
  }
  get nextAttemptAt(): Date | null {
    return this.state.nextAttemptAt;
  }
  get status(): RunStatus {
    return this.state.status;
  }
  get attemptCount(): number {
    return this.state.attemptCount;
  }
  get cancelReason(): CancelReason | null {
    return this.state.cancelReason;
  }
  get version(): number {
    return this.state.version;
  }
  /** The version the stored row must still have for this run's changes to be written. */
  get loadedVersion(): number {
    return this.versionAtLoad;
  }
  get isOpen(): boolean {
    return isOpenRunStatus(this.state.status);
  }
  get isRunning(): boolean {
    return this.state.status === "running";
  }
  /** Not finished yet: open (`pending`/`retrying`) or executing (`running`). */
  get isLive(): boolean {
    return this.isOpen || this.isRunning;
  }
  get lastError(): RunError | null {
    return this.state.lastError;
  }
  get result(): JsonValue | null {
    return this.state.result;
  }
  /** The attempt a hand-off or withdrawal concerns. */
  get nextAttemptNo(): number {
    return this.state.attemptCount + 1;
  }

  /** Cancels an open run (`pending` or `retrying`). */
  cancel(reason: CancelReason, now: Date): void {
    if (!this.isOpen) throw new InvalidStateTransitionError(this.state.status, "cancel");
    this.change({ status: "cancelled", cancelReason: reason, nextAttemptAt: null }, now);
  }

  /** Makes an open run due at `now` (a late resume, FR-032). Its planned time is unchanged. */
  dueNow(now: Date): void {
    if (!this.isOpen) throw new InvalidStateTransitionError(this.state.status, "dueNow");
    this.change({ nextAttemptAt: now }, now);
  }

  // ---- execution (003 data-model §1.1) ---------------------------------------------------------------

  /** `pending` (attempt 1) or `retrying` (its next attempt) → `running`. */
  start(attemptNo: number, now: Date): void {
    if (!this.isOpen || attemptNo !== this.nextAttemptNo) {
      throw new InvalidStateTransitionError(this.state.status, "start");
    }
    this.change({ status: "running", attemptCount: attemptNo, nextAttemptAt: null }, now);
  }

  /** `running` → `success`, storing the executor's result. */
  succeed(result: JsonValue, now: Date): void {
    this.requireRunning("succeed");
    this.change({ status: "success", result, nextAttemptAt: null }, now);
  }

  /** `running` → `retrying`: the next attempt is planned at `at`. */
  scheduleRetry(error: RunError, at: Date, now: Date): void {
    this.requireRunning("scheduleRetry");
    this.change({ status: "retrying", lastError: error, nextAttemptAt: at }, now);
  }

  /** `running` → `failed`, for good. */
  fail(error: RunError, now: Date): void {
    this.requireRunning("fail");
    this.change({ status: "failed", lastError: error, nextAttemptAt: null }, now);
  }

  /** Moves a `retrying` run's planned retry to `at` without using an attempt (overlap, FR-009). */
  postpone(at: Date, now: Date): void {
    if (this.state.status !== "retrying")
      throw new InvalidStateTransitionError(this.state.status, "postpone");
    this.change({ nextAttemptAt: at }, now);
  }

  snapshot(): TaskRunProps {
    return { ...this.state };
  }

  private requireRunning(action: LifecycleAction): void {
    if (!this.isRunning) throw new InvalidStateTransitionError(this.state.status, action);
  }

  private change(patch: Partial<TaskRunProps>, now: Date): void {
    this.state = { ...this.state, ...patch, updatedAt: now, version: this.state.version + 1 };
  }
}
