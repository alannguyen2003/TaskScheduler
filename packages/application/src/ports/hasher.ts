/** Cryptographic hashing, for the idempotency request fingerprint (research R3). */
export interface Hasher {
  /** Lowercase hex SHA-256 of the UTF-8 encoding of `text`. */
  sha256(text: string): string;
}

export const HASHER = Symbol("HASHER");
