import type { Clock } from "../ports/clock.js";
import type { TestApi } from "./test-api.js";

export interface ClockHarness {
  readonly clock: Clock;
  /** Let `ms` milliseconds of this clock's time pass (fake: jump; system: really wait). */
  readonly advance: (ms: number) => Promise<void>;
}

/** Behaviour every `Clock` implementation must share (Constitution V). */
export function describeClockContract(
  t: TestApi,
  label: string,
  setup: () => ClockHarness | Promise<ClockHarness>,
): void {
  t.describe(`Clock contract: ${label}`, () => {
    t.it("returns a fresh Date on each call (mutating one does not affect the next)", async () => {
      const { clock } = await setup();
      const first = clock.now();
      const before = first.getTime();
      first.setTime(0);

      t.expect(clock.now().getTime()).toBeGreaterThanOrEqual(before);
    });

    t.it("never goes backwards", async () => {
      const { clock, advance } = await setup();
      const first = clock.now().getTime();
      await advance(5);

      t.expect(clock.now().getTime()).toBeGreaterThanOrEqual(first);
    });

    t.it("resolves delay(ms) only after ms have passed", async () => {
      const { clock, advance } = await setup();
      let done = false;
      const pending = clock.delay(40).then(() => {
        done = true;
      });

      await advance(5);
      t.expect(done).toBe(false);

      await advance(60);
      await pending;
      t.expect(done).toBe(true);
    });

    t.it("resolves delay(0)", async () => {
      const { clock } = await setup();

      await t.expect(clock.delay(0)).resolves.toBeUndefined();
    });

    t.it("rejects delay with the abort reason as soon as the signal aborts", async () => {
      const { clock } = await setup();
      const controller = new AbortController();
      const pending = clock.delay(60_000, controller.signal);

      controller.abort(new Error("stopped by test"));

      await t.expect(pending).rejects.toThrow("stopped by test");
    });

    t.it("rejects immediately when the signal is already aborted", async () => {
      const { clock } = await setup();
      const controller = new AbortController();
      controller.abort(new Error("already aborted"));

      await t.expect(clock.delay(10, controller.signal)).rejects.toThrow("already aborted");
    });
  });
}
