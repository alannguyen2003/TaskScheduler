import type { FileRefGenerator } from "../ports/file-ref-generator.js";

/** Predictable references for tests: `upl_000…001`, `upl_000…002`, … */
export class SequentialFileRefGenerator implements FileRefGenerator {
  #next: number;

  constructor(start = 1) {
    this.#next = start;
  }

  next(): string {
    const ref = `upl_${this.#next.toString(16).padStart(32, "0")}`;
    this.#next += 1;
    return ref;
  }
}
