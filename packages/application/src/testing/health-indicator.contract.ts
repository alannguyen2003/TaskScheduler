import type { HealthIndicator } from "../ports/health-indicator.js";
import type { TestApi } from "./test-api.js";

export interface HealthIndicatorHarness {
  /** An indicator whose dependency is reachable. */
  readonly makeUp: () => HealthIndicator | Promise<HealthIndicator>;
  /** An indicator whose dependency is unreachable. */
  readonly makeDown: () => HealthIndicator | Promise<HealthIndicator>;
}

const PROMPT_MS = 100;

/** Resolves "settled" once `promise` settles, or "pending" if it is still pending after `ms`. */
function settledWithin(promise: Promise<unknown>, ms: number): Promise<"settled" | "pending"> {
  const settled = promise.then(
    () => "settled" as const,
    () => "settled" as const,
  );
  const pending = new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), ms));
  return Promise.race([settled, pending]);
}

/** Behaviour every `HealthIndicator` implementation must share (Constitution V). */
export function describeHealthIndicatorContract(
  t: TestApi,
  label: string,
  harness: HealthIndicatorHarness,
): void {
  t.describe(`HealthIndicator contract: ${label}`, () => {
    t.it("resolves when the dependency is reachable", async () => {
      const indicator = await harness.makeUp();

      await t.expect(indicator.check(new AbortController().signal)).resolves.toBeUndefined();
    });

    t.it("rejects when the dependency is unreachable", async () => {
      const indicator = await harness.makeDown();

      await t.expect(indicator.check(new AbortController().signal)).rejects.toThrow();
    });

    t.it(`settles within ${PROMPT_MS} ms once its signal aborts`, async () => {
      const indicator = await harness.makeDown();
      const controller = new AbortController();
      const check = indicator.check(controller.signal);

      controller.abort(new Error("readiness timeout"));

      t.expect(await settledWithin(check, PROMPT_MS)).toBe("settled");
    });
  });
}
