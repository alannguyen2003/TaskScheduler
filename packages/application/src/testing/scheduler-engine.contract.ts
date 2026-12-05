import type { Clock } from "../ports/clock.js";
import type { DeliveryHandler, ScheduledDelivery, SchedulerEngine } from "../ports/scheduler.js";
import { describeSchedulerProducerContract } from "./scheduler-producer.contract.js";
import type { TestApi } from "./test-api.js";

/** One isolated backing store (its own queue prefix, or emptied tables). Its engines share it. */
export interface EngineStore {
  make(options: { readonly concurrency: number }): Promise<SchedulerEngine>;
  /** Simulates a crash: drop the consumer without releasing what it holds. */
  crash(engine: SchedulerEngine): Promise<void>;
}

/** specs/003-scheduler-engine/contracts/scheduler-engine.md, "Suite". */
export interface SchedulerEngineHarness {
  /** Real time (the suite measures delivery times with it). */
  readonly clock: Clock;
  store(): Promise<EngineStore>;
  /** Make the backing store unreachable, and back again (E11, E13). */
  outage(): Promise<{ restore(): Promise<void> }>;
  /** How late after `dueAt` a delivery may arrive (E1). */
  readonly toleranceMs: number;
  /** Lease or stall timeout configured for the test instances (E7). */
  readonly redeliveryAfterCrashMs: number;
  /** The deliverable runs of an engine, for 002's producer suite (P1–P4), if it can be read. */
  readonly probe?: (engine: SchedulerEngine) => ReadonlyMap<string, { attempt: number; dueAt: Date }>;
}

interface Received {
  readonly runId: string;
  readonly attempt: number;
  readonly dueAt: number;
  readonly at: number;
}

const REDELIVERY_AFTER_REJECT_MS = 5000;

/** Records every delivery a handler receives, with its arrival time; the behaviour is swappable. */
class Recorder {
  readonly received: Received[] = [];
  inFlight = 0;
  maxInFlight = 0;
  behaviour: (delivery: ScheduledDelivery, nth: number) => Promise<void> = () => Promise.resolve();

  constructor(private readonly clock: Clock) {}

  readonly handler: DeliveryHandler = async (delivery) => {
    this.received.push({
      runId: delivery.runId,
      attempt: delivery.attempt,
      dueAt: delivery.dueAt.getTime(),
      at: this.clock.now().getTime(),
    });
    const nth = this.received.filter((r) => r.runId === delivery.runId).length;
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      await this.behaviour(delivery, nth);
    } finally {
      this.inFlight -= 1;
    }
  };

  of(runId: string): Received[] {
    return this.received.filter((r) => r.runId === runId);
  }
}

let counter = 0;
const runId = (label: string) => {
  counter += 1;
  return `engine-${label}-${counter}`;
};

/**
 * Obligations E1–E13 every `SchedulerEngine` must meet, with real time and short intervals,
 * plus 002's producer suite (Constitution IV/V; SC-008). Imports nothing from vitest.
 */
export function describeSchedulerEngineContract(
  t: TestApi,
  label: string,
  harness: SchedulerEngineHarness,
): void {
  const { clock, toleranceMs } = harness;
  const now = () => clock.now().getTime();
  const delivery = (id: string, inMs: number, attempt = 1): ScheduledDelivery => ({
    runId: id,
    attempt,
    dueAt: new Date(now() + inMs),
    correlationId: "corr-engine-contract",
  });
  const sleep = (ms: number) => clock.delay(ms);
  const never = () => new Promise<void>(() => undefined);

  async function waitFor(condition: () => boolean, timeoutMs: number): Promise<boolean> {
    const deadline = now() + timeoutMs;
    while (!condition()) {
      if (now() > deadline) return false;
      await sleep(25);
    }
    return true;
  }

  /** Runs a test body with a fresh store; stops every engine made from it afterwards. */
  async function withStore(body: (make: Maker, store: EngineStore) => Promise<void>): Promise<void> {
    const store = await harness.store();
    const engines: SchedulerEngine[] = [];
    const crashed = new Set<SchedulerEngine>();
    const make: Maker = async (concurrency = 4) => {
      const engine = await store.make({ concurrency });
      engines.push(engine);
      return engine;
    };
    const crash = async (engine: SchedulerEngine) => {
      crashed.add(engine);
      await store.crash(engine);
    };
    try {
      await body(make, { make: store.make.bind(store), crash });
    } finally {
      for (const engine of engines) {
        if (!crashed.has(engine)) await engine.stop({ drainMs: 0 }).catch(() => undefined);
      }
    }
  }
  type Maker = (concurrency?: number) => Promise<SchedulerEngine>;

  t.describe(`SchedulerEngine contract: ${label}`, () => {
    t.it("E1, E2: delivers at or after dueAt, within the tolerance", async () => {
      await withStore(async (make) => {
        const engine = await make();
        const recorder = new Recorder(clock);
        await engine.start(recorder.handler);
        const id = runId("e1");

        await engine.scheduleRun(delivery(id, 800));
        t.expect(await waitFor(() => recorder.of(id).length > 0, 800 + toleranceMs + 2000)).toBe(true);

        const [got] = recorder.of(id);
        t.expect(got && got.at >= got.dueAt).toBe(true);
        t.expect((got?.at ?? 0) - (got?.dueAt ?? 0)).toBeLessThanOrEqual(toleranceMs);
        t.expect(got?.attempt).toBe(1);
      });
    });

    t.it("E3: a dueAt in the past is delivered at once", async () => {
      await withStore(async (make) => {
        const engine = await make();
        const recorder = new Recorder(clock);
        await engine.start(recorder.handler);
        const id = runId("e3");
        const start = now();

        await engine.scheduleRun(delivery(id, -60_000));

        t.expect(await waitFor(() => recorder.of(id).length > 0, toleranceMs + 2000)).toBe(true);
        t.expect((recorder.of(id)[0]?.at ?? Infinity) - start).toBeLessThanOrEqual(toleranceMs);
      });
    });

    t.it("E4: the same (run, attempt) twice is one delivery; a new dueAt replaces the old one", async () => {
      await withStore(async (make) => {
        const engine = await make();
        const recorder = new Recorder(clock);
        await engine.start(recorder.handler);
        const same = runId("e4-same");
        const moved = runId("e4-moved");

        const once = delivery(same, 300);
        await engine.scheduleRun(once);
        await engine.scheduleRun(once);
        await engine.scheduleRun(delivery(moved, 300));
        const later = delivery(moved, 1500);
        await engine.scheduleRun(later);

        await waitFor(() => recorder.of(moved).length > 0, 1500 + toleranceMs + 2000);
        await sleep(500);
        t.expect(recorder.of(same)).toHaveLength(1);
        t.expect(recorder.of(moved)).toHaveLength(1);
        t.expect((recorder.of(moved)[0]?.at ?? 0) >= later.dueAt.getTime()).toBe(true);
      });
    });

    t.it("E5: unscheduleRun before due prevents delivery; scheduling again restores it", async () => {
      await withStore(async (make) => {
        const engine = await make();
        const recorder = new Recorder(clock);
        await engine.start(recorder.handler);
        const id = runId("e5");

        await engine.scheduleRun(delivery(id, 500));
        await engine.unscheduleRun(id);
        await sleep(500 + toleranceMs + 300);
        t.expect(recorder.of(id)).toHaveLength(0);

        await engine.scheduleRun(delivery(id, 200));
        t.expect(await waitFor(() => recorder.of(id).length > 0, 200 + toleranceMs + 2000)).toBe(true);
      });
    });

    t.it("E6: two engines on one store deliver each delivery exactly once in total", async () => {
      await withStore(async (make) => {
        const first = await make();
        const second = await make();
        const recorder = new Recorder(clock);
        recorder.behaviour = () => sleep(20);
        await first.start(recorder.handler);
        await second.start(recorder.handler);
        const ids = Array.from({ length: 20 }, () => runId("e6"));

        for (const id of ids) await first.scheduleRun(delivery(id, 300));

        t.expect(
          await waitFor(() => ids.every((id) => recorder.of(id).length > 0), 300 + toleranceMs + 5000),
        ).toBe(true);
        await sleep(500);
        t.expect(ids.filter((id) => recorder.of(id).length !== 1)).toEqual([]);
      });
    });

    t.it(
      "E7: a delivery held by a crashed consumer is delivered again after the lease or stall timeout",
      async () => {
        await withStore(async (make, store) => {
          const crashing = await make();
          const held = new Recorder(clock);
          held.behaviour = never;
          await crashing.start(held.handler);
          const id = runId("e7");
          await crashing.scheduleRun(delivery(id, 0));
          t.expect(await waitFor(() => held.of(id).length > 0, toleranceMs + 2000)).toBe(true);

          await store.crash(crashing);
          const survivor = await make();
          const recorder = new Recorder(clock);
          await survivor.start(recorder.handler);

          t.expect(
            await waitFor(
              () => recorder.of(id).length > 0,
              harness.redeliveryAfterCrashMs + toleranceMs + 5000,
            ),
          ).toBe(true);
        });
      },
    );

    t.it("E8: a rejected delivery comes back after about 5 s; a resolved one never does", async () => {
      await withStore(async (make) => {
        const engine = await make();
        const recorder = new Recorder(clock);
        recorder.behaviour = (_delivery, nth) =>
          nth === 1 ? Promise.reject(new Error("handler failed")) : Promise.resolve();
        await engine.start(recorder.handler);
        const id = runId("e8");

        await engine.scheduleRun(delivery(id, 0));
        t.expect(
          await waitFor(() => recorder.of(id).length >= 2, REDELIVERY_AFTER_REJECT_MS + toleranceMs + 3000),
        ).toBe(true);
        const [first, second] = recorder.of(id);
        const gap = (second?.at ?? 0) - (first?.at ?? 0);
        t.expect(gap).toBeGreaterThanOrEqual(REDELIVERY_AFTER_REJECT_MS - 500);
        t.expect(second?.attempt).toBe(1);

        await sleep(1000);
        t.expect(recorder.of(id)).toHaveLength(2);
      });
    });

    t.it(
      "E9, E10: stop takes nothing new, returns within drainMs + 1 s, and deliveries survive a restart",
      async () => {
        await withStore(async (make) => {
          const engine = await make();
          const recorder = new Recorder(clock);
          recorder.behaviour = never;
          await engine.start(recorder.handler);
          const busy = runId("e9-busy");
          const waiting = runId("e9-waiting");
          await engine.scheduleRun(delivery(busy, 0));
          t.expect(await waitFor(() => recorder.of(busy).length > 0, toleranceMs + 2000)).toBe(true);
          await engine.scheduleRun(delivery(waiting, 1500));

          const stopping = now();
          await engine.stop({ drainMs: 500 });
          t.expect(now() - stopping).toBeLessThanOrEqual(500 + 1000);

          await sleep(1500 + toleranceMs);
          t.expect(recorder.of(waiting)).toHaveLength(0);

          const restarted = await make();
          const after = new Recorder(clock);
          await restarted.start(after.handler);
          t.expect(await waitFor(() => after.of(waiting).length > 0, toleranceMs + 3000)).toBe(true);
        });
      },
    );

    t.it("E11: check resolves while the store is up and rejects while it is down", async () => {
      await withStore(async (make) => {
        const engine = await make();
        const timed = () => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(new Error("readiness timeout")), 2000);
          return engine.check(controller.signal).finally(() => clearTimeout(timer));
        };

        await t.expect(timed()).resolves.toBeUndefined();
        const outage = await harness.outage();
        try {
          await t.expect(timed()).rejects.toThrow();
        } finally {
          await outage.restore();
        }
      });
    });

    t.it("E12: at most `concurrency` handler calls are in flight", async () => {
      await withStore(async (make) => {
        const engine = await make(2);
        const recorder = new Recorder(clock);
        recorder.behaviour = () => sleep(300);
        await engine.start(recorder.handler);
        const ids = Array.from({ length: 6 }, () => runId("e12"));

        for (const id of ids) await engine.scheduleRun(delivery(id, 0));

        t.expect(await waitFor(() => ids.every((id) => recorder.of(id).length > 0), toleranceMs + 6000)).toBe(
          true,
        );
        t.expect(recorder.maxInFlight).toBeLessThanOrEqual(2);
        t.expect(recorder.maxInFlight).toBe(2);
      });
    });

    t.it(
      "E13: the same consumer resumes after an outage and delivers what was handed off before it",
      async () => {
        await withStore(async (make) => {
          const engine = await make();
          const recorder = new Recorder(clock);
          await engine.start(recorder.handler);
          const id = runId("e13");
          await engine.scheduleRun(delivery(id, 2500));

          const outage = await harness.outage();
          await sleep(1000);
          await outage.restore();

          t.expect(await waitFor(() => recorder.of(id).length > 0, 2500 + toleranceMs + 15_000)).toBe(true);
          t.expect(recorder.of(id)).toHaveLength(1);
        });
      },
    );
  });

  // 002's producer obligations (P1, P2, P4) hold for every engine too.
  const { probe } = harness;
  describeSchedulerProducerContract(t, label, {
    make: async () => (await harness.store()).make({ concurrency: 1 }),
    ...(probe ? { probe } : {}),
  });
}
