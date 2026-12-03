import type { Clock } from "../ports/clock.js";

interface PendingTimer {
  readonly due: number;
  readonly seq: number;
  readonly fire: () => void;
}

const DEFAULT_START = "2026-01-01T00:00:00.000Z";

/** Let promise continuations queued by a resolved timer run before the test continues. */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

/**
 * Deterministic `Clock` for tests: time only moves when `advance`/`set` is called, and
 * `advance` fires due delays in due-time order, each seeing its own due time as "now".
 */
export class FakeClock implements Clock {
  #now: number;
  #seq = 0;
  #timers: PendingTimer[] = [];

  constructor(start: Date | string = DEFAULT_START) {
    this.#now = new Date(start).getTime();
  }

  now(): Date {
    return new Date(this.#now);
  }

  set(instant: Date | string): void {
    this.#now = new Date(instant).getTime();
  }

  pendingTimers(): number {
    return this.#timers.length;
  }

  delay(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason as Error);
    return new Promise<void>((resolve, reject) => {
      const onAbort = (): void => {
        this.#timers = this.#timers.filter((timer) => timer !== pending);
        reject(signal?.reason as Error);
      };
      const pending: PendingTimer = {
        due: this.#now + Math.max(0, ms),
        seq: (this.#seq += 1),
        fire: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        },
      };
      if (ms <= 0) {
        pending.fire();
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#timers.push(pending);
    });
  }

  async advance(ms: number): Promise<void> {
    const target = this.#now + ms;
    for (;;) {
      const next = this.#timers
        .filter((timer) => timer.due <= target)
        .sort((a, b) => a.due - b.due || a.seq - b.seq)[0];
      if (!next) break;
      this.#timers = this.#timers.filter((timer) => timer !== next);
      this.#now = next.due;
      next.fire();
      await flushMicrotasks();
    }
    this.#now = target;
    await flushMicrotasks();
  }
}
