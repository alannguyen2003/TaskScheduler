import type { ScheduledDelivery, SchedulerPort } from "../ports/scheduler.js";

export type SchedulerCall =
  | { readonly kind: "schedule"; readonly delivery: ScheduledDelivery; readonly failed: boolean }
  | { readonly kind: "unschedule"; readonly runId: string; readonly failed: boolean };

export interface CurrentDelivery {
  readonly attempt: number;
  readonly dueAt: Date;
  readonly correlationId: string;
}

/**
 * `SchedulerPort` for tests. Records every call and keeps the deliverable state as an upsert per
 * `(runId, attempt)` (contracts/scheduler-port.md P1, P2, P4). `failNext(n)` makes the next n
 * calls reject without changing state (P6, SC-007).
 */
export class RecordingScheduler implements SchedulerPort {
  readonly calls: SchedulerCall[] = [];
  readonly #deliveries = new Map<string, Map<number, CurrentDelivery>>();
  #failuresLeft = 0;
  #failure: Error = new Error("scheduler unavailable");

  /** Successful `scheduleRun` calls, oldest first. */
  get scheduled(): readonly ScheduledDelivery[] {
    return this.calls.flatMap((call) => (call.kind === "schedule" && !call.failed ? [call.delivery] : []));
  }

  /** Successful `unscheduleRun` calls, oldest first. */
  get unscheduled(): readonly string[] {
    return this.calls.flatMap((call) => (call.kind === "unschedule" && !call.failed ? [call.runId] : []));
  }

  /** The deliverable runs: per run, its highest pending attempt. */
  current(): Map<string, CurrentDelivery> {
    const result = new Map<string, CurrentDelivery>();
    for (const [runId, attempts] of this.#deliveries) {
      const highest = Math.max(...attempts.keys());
      const delivery = attempts.get(highest);
      if (delivery) result.set(runId, delivery);
    }
    return result;
  }

  /** The next `count` calls reject with `error` (use `Infinity` for "always"). */
  failNext(count: number, error: Error = new Error("scheduler unavailable")): void {
    this.#failuresLeft = count;
    this.#failure = error;
  }

  scheduleRun(delivery: ScheduledDelivery): Promise<void> {
    if (this.#fail()) {
      this.calls.push({ kind: "schedule", delivery, failed: true });
      return Promise.reject(this.#failure);
    }
    this.calls.push({ kind: "schedule", delivery, failed: false });
    const attempts = this.#deliveries.get(delivery.runId) ?? new Map<number, CurrentDelivery>();
    attempts.set(delivery.attempt, {
      attempt: delivery.attempt,
      dueAt: delivery.dueAt,
      correlationId: delivery.correlationId,
    });
    this.#deliveries.set(delivery.runId, attempts);
    return Promise.resolve();
  }

  unscheduleRun(runId: string): Promise<void> {
    if (this.#fail()) {
      this.calls.push({ kind: "unschedule", runId, failed: true });
      return Promise.reject(this.#failure);
    }
    this.calls.push({ kind: "unschedule", runId, failed: false });
    this.#deliveries.delete(runId);
    return Promise.resolve();
  }

  #fail(): boolean {
    if (this.#failuresLeft <= 0) return false;
    this.#failuresLeft -= 1;
    return true;
  }
}
