// 003 T076 — PeriodicJob: the worker's resync and stall-recovery loop (research R9, R10, R15).
import type { CorrelationContext } from "@sta/application";
import { FakeClock, InMemoryLogger } from "@sta/application/testing";
import { describe, expect, it } from "vitest";
import { PeriodicJob } from "./periodic-job.js";

const INTERVAL_MS = 60_000;

/** Records each scope it opens and serves its id inside it. */
class RecordingCorrelation implements CorrelationContext {
  readonly opened: string[] = [];
  #current: string | undefined;

  run<T>(id: string, fn: () => T): T {
    this.opened.push(id);
    const previous = this.#current;
    this.#current = id;
    try {
      return fn();
    } finally {
      this.#current = previous;
    }
  }

  currentId(): string | undefined {
    return this.#current;
  }
}

function setup(work: () => Promise<unknown>) {
  const clock = new FakeClock("2026-12-04T10:00:00.000Z");
  const logger = new InMemoryLogger();
  const correlation = new RecordingCorrelation();
  let n = 0;
  const job = new PeriodicJob({
    name: "resync",
    intervalMs: INTERVAL_MS,
    clock,
    logger,
    correlation,
    ids: { next: () => `corr-pass-${(n += 1)}` },
    work,
  });
  return { clock, logger, correlation, job };
}

/** A pass the test settles by hand. */
function controllable() {
  const settles: (() => void)[] = [];
  let calls = 0;
  const work = () => {
    calls += 1;
    return new Promise<void>((resolve) => settles.push(resolve));
  };
  return { work, settle: () => settles.shift()?.(), calls: () => calls };
}

describe("PeriodicJob", () => {
  it("runs a pass every interval, starting one interval after start()", async () => {
    let calls = 0;
    const { clock, job } = setup(() => Promise.resolve((calls += 1)));

    job.start();
    expect(calls).toBe(0);
    await clock.advance(INTERVAL_MS);
    expect(calls).toBe(1);
    await clock.advance(INTERVAL_MS);
    await clock.advance(INTERVAL_MS);
    expect(calls).toBe(3);
    await job.stop();
  });

  it("never starts a pass while the previous one runs; the next interval counts from its end", async () => {
    const pass = controllable();
    const { clock, job } = setup(pass.work);
    job.start();

    await clock.advance(INTERVAL_MS);
    await clock.advance(INTERVAL_MS * 3);
    expect(pass.calls()).toBe(1);

    pass.settle();
    await clock.advance(0);
    expect(pass.calls()).toBe(1);
    await clock.advance(INTERVAL_MS);
    expect(pass.calls()).toBe(2);
    pass.settle();
    await job.stop();
  });

  it("runs each pass in a fresh correlation scope", async () => {
    const seen: (string | undefined)[] = [];
    const { clock, correlation, job } = setup(() => {
      seen.push(correlation.currentId());
      return Promise.resolve();
    });
    job.start();

    await clock.advance(INTERVAL_MS);
    await clock.advance(INTERVAL_MS);

    expect(seen).toEqual(["corr-pass-1", "corr-pass-2"]);
    expect(correlation.opened).toEqual(["corr-pass-1", "corr-pass-2"]);
    await job.stop();
  });

  it("logs a failed pass as periodic_job.failed, never throws, and keeps running", async () => {
    let calls = 0;
    const { clock, logger, job } = setup(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error("boom")) : Promise.resolve();
    });
    job.start();

    await clock.advance(INTERVAL_MS);
    await clock.advance(INTERVAL_MS);

    expect(calls).toBe(2);
    expect(logger.byEvent("periodic_job.failed")).toHaveLength(1);
    expect(logger.byEvent("periodic_job.failed")[0]).toMatchObject({
      level: "error",
      fields: { job: "resync" },
    });
    await expect(job.stop()).resolves.toBeUndefined();
  });

  it("stop() waits for the running pass and prevents the next", async () => {
    const pass = controllable();
    const { clock, job } = setup(pass.work);
    job.start();
    await clock.advance(INTERVAL_MS);

    let stopped = false;
    const stopping = job.stop().then(() => {
      stopped = true;
    });
    await clock.advance(0);
    expect(stopped).toBe(false);

    pass.settle();
    await stopping;
    expect(stopped).toBe(true);
    await clock.advance(INTERVAL_MS * 5);
    expect(pass.calls()).toBe(1);
    expect(clock.pendingTimers()).toBe(0);
  });

  it("stop() before any pass leaves no timer behind, and is safe to call twice", async () => {
    let calls = 0;
    const { clock, job } = setup(() => Promise.resolve((calls += 1)));
    job.start();

    await job.stop();
    await job.stop();
    await clock.advance(INTERVAL_MS * 2);

    expect(calls).toBe(0);
    expect(clock.pendingTimers()).toBe(0);
  });
});
