import type { Random } from "@sta/application";

/** The production `Random`: `Math.random`, which already returns a value in `[0, 1)`. */
export class MathRandom implements Random {
  next(): number {
    return Math.random();
  }
}
