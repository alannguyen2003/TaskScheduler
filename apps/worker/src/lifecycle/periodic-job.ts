import type { Clock, CorrelationContext, IdGenerator, Logger } from "@sta/application";

export interface PeriodicJobOptions {
  /** Names the job on `periodic_job.failed` (contracts/logging.md). */
  readonly name: "resync" | "stall_recovery";
  readonly intervalMs: number;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly correlation: CorrelationContext;
  readonly ids: IdGenerator;
  /** One pass. It should log its own failures; a rejection is only logged here, never thrown. */
  readonly work: () => Promise<unknown>;
}

/**
 * Runs a pass every `intervalMs` (research R9, R10): the first one interval after `start()`, the
 * next one interval after the previous pass ended, so passes never overlap. Each pass runs in a
 * fresh correlation scope (research R15). `stop()` waits for the running pass and prevents the
 * next.
 */
export class PeriodicJob {
  #control: AbortController | undefined;
  #loop: Promise<void> | undefined;

  constructor(private readonly options: PeriodicJobOptions) {}

  start(): void {
    if (this.#control) return;
    const control = new AbortController();
    this.#control = control;
    this.#loop = this.#run(control.signal);
  }

  async stop(): Promise<void> {
    this.#control?.abort();
    await this.#loop;
  }

  async #run(signal: AbortSignal): Promise<void> {
    const { clock, intervalMs } = this.options;
    while (!signal.aborted) {
      try {
        await clock.delay(intervalMs, signal);
      } catch {
        return; // aborted by stop()
      }
      await this.#pass();
    }
  }

  async #pass(): Promise<void> {
    const { correlation, ids, logger, name, work } = this.options;
    try {
      await correlation.run(ids.next(), work);
    } catch (err) {
      logger.error("periodic_job.failed", { job: name, err });
    }
  }
}
