/** Produces unique, time-ordered identifiers (UUID v7 in production). */
export interface IdGenerator {
  next(): string;
}

export const ID_GENERATOR = Symbol("ID_GENERATOR");
