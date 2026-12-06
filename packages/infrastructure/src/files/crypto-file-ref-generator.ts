import { randomBytes } from "node:crypto";
import type { FileRefGenerator } from "@sta/application";

/** Upload references with 128 random bits: `upl_` + 32 lowercase hex (FR-016, research R12). */
export class CryptoFileRefGenerator implements FileRefGenerator {
  next(): string {
    return `upl_${randomBytes(16).toString("hex")}`;
  }
}
