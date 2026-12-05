import { describe, expect, it } from "vitest";
import { SeededRandom } from "./seeded-random.js";

const take = (random: SeededRandom, n: number) => Array.from({ length: n }, () => random.next());

describe("SeededRandom", () => {
  it("gives the same sequence for the same seed", () => {
    expect(take(new SeededRandom(42), 20)).toEqual(take(new SeededRandom(42), 20));
  });

  it("gives different sequences for different seeds", () => {
    expect(take(new SeededRandom(1), 5)).not.toEqual(take(new SeededRandom(2), 5));
  });

  it("stays in [0, 1)", () => {
    for (const value of take(new SeededRandom(7), 10_000)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});
