import type { Random } from "../ports/random.js";
import type { TestApi } from "./test-api.js";

export interface RandomHarness {
  readonly make: () => Random;
}

const CALLS = 10_000;

/** Behaviour every `Random` must share (Constitution V; 003 data-model §2.4). */
export function describeRandomContract(t: TestApi, label: string, harness: RandomHarness): void {
  t.describe(`Random contract: ${label}`, () => {
    t.it(`returns finite numbers in [0, 1) over ${CALLS} calls, never throwing`, () => {
      const random = harness.make();
      let outside = 0;
      for (let i = 0; i < CALLS; i += 1) {
        const value = random.next();
        if (!Number.isFinite(value) || value < 0 || value >= 1) outside += 1;
      }
      t.expect(outside).toBe(0);
    });

    t.it("does not return the same value every time", () => {
      const random = harness.make();
      const seen = new Set<number>();
      for (let i = 0; i < 100; i += 1) seen.add(random.next());
      t.expect(seen.size > 1).toBe(true);
    });
  });
}
