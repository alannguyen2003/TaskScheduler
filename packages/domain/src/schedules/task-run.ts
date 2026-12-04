import type { JsonValue } from "../shared/canonical-json.js";
import { InvalidStateTransitionError } from "./errors.js";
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
 * One planned execution of a schedule (data-model §1.3). Feature 002 only creates `pending` runs
 * and moves open runs to `cancelled` or due-now; the rest of the run state machine is feature 003.
 */
export class TaskRun {
  private constructor(private state: TaskRunProps) {}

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
  get isOpen(): boolean {
    return isOpenRunStatus(this.state.status);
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

  snapshot(): TaskRunProps {
    return { ...this.state };
  }

  private change(patch: Partial<TaskRunProps>, now: Date): void {
    this.state = { ...this.state, ...patch, updatedAt: now, version: this.state.version + 1 };
  }
}
