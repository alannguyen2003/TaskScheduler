import { InvalidPayloadError } from "./errors.js";

declare const brand: unique symbol;
type Branded<T, B extends string> = T & { readonly [brand]: B };

export type IdempotencyKey = Branded<string, "IdempotencyKey">;
export type SourceName = Branded<string, "SourceName">;
export type RequestFingerprint = Branded<string, "RequestFingerprint">;

const KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const SOURCE_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

const ALLOWED = "letters, digits, '-', '_', '.', ':'";

export const IdempotencyKey = {
  of(value: string): IdempotencyKey {
    if (!KEY_PATTERN.test(value)) {
      throw new InvalidPayloadError([
        { path: "idempotencyKey", message: `must be 1–128 characters: ${ALLOWED}` },
      ]);
    }
    return value as IdempotencyKey;
  },
};

export const SourceName = {
  of(value: string): SourceName {
    if (!SOURCE_PATTERN.test(value)) {
      throw new InvalidPayloadError([{ path: "source", message: `must be 1–64 characters: ${ALLOWED}` }]);
    }
    return value as SourceName;
  },
};

export const RequestFingerprint = {
  /** A SHA-256 hex digest. A malformed one is a bug in the hasher, not bad input. */
  of(value: string): RequestFingerprint {
    if (!FINGERPRINT_PATTERN.test(value)) {
      throw new Error("RequestFingerprint must be 64 lowercase hex characters");
    }
    return value as RequestFingerprint;
  },
};
