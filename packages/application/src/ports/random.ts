/** A source of randomness, injected so retry jitter is deterministic in tests (003 research R6). */
export interface Random {
  /** A finite number in `[0, 1)`. Never throws. */
  next(): number;
}

export const RANDOM = Symbol("RANDOM");
