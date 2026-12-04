import { createHash } from "node:crypto";
import type { Hasher } from "@sta/application";

/** `Hasher` on `node:crypto`: lowercase hex SHA-256 of the UTF-8 text (research R3). */
export class Sha256Hasher implements Hasher {
  sha256(text: string): string {
    return createHash("sha256").update(text, "utf8").digest("hex");
  }
}
