// 003 T007 — backoff with equal jitter (research R6, FR-019, SC-004).
import { describe, expect, it } from "vitest";
import { backoffDelayMs } from "./retry-policy.js";

const defaults = { baseMs: 2000, maxMs: 60_000 };

/** Deterministic values spread over [0, 1), without a random source. */
const samples = Array.from({ length: 1000 }, (_, i) => (i * 0.6180339887) % 1);

describe("backoffDelayMs", () => {
  it.each([
    [1, 1000, 2000],
    [2, 2000, 4000],
    [3, 4000, 8000],
  ])("after failed attempt %i waits between %i and %i ms at the defaults", (n, low, high) => {
    for (const r of samples) {
      const delay = backoffDelayMs(n, defaults, r);
      expect(delay).toBeGreaterThanOrEqual(low);
      expect(delay).toBeLessThanOrEqual(high);
    }
  });

  it("gives d/2 for r = 0 and stays at most d as r approaches 1", () => {
    expect(backoffDelayMs(1, defaults, 0)).toBe(1000);
    expect(backoffDelayMs(1, defaults, 0.999_999)).toBeLessThanOrEqual(2000);
    expect(backoffDelayMs(1, defaults, 0.5)).toBe(1500);
  });

  it("caps the delay at maxMs, also for very large attempt numbers", () => {
    expect(backoffDelayMs(6, defaults, 0)).toBe(30_000);
    expect(backoffDelayMs(7, defaults, 0)).toBe(30_000);
    expect(backoffDelayMs(1000, defaults, 0.999)).toBeLessThanOrEqual(60_000);
    for (const r of samples) {
      for (const n of [1, 5, 10, 50]) expect(backoffDelayMs(n, defaults, r)).toBeLessThanOrEqual(60_000);
    }
  });

  it("returns whole milliseconds", () => {
    for (const r of samples)
      expect(Number.isInteger(backoffDelayMs(3, { baseMs: 333, maxMs: 60_000 }, r))).toBe(true);
  });

  it("keeps the cap when the base is larger than the maximum", () => {
    expect(backoffDelayMs(1, { baseMs: 5000, maxMs: 1000 }, 0)).toBe(500);
  });
});
