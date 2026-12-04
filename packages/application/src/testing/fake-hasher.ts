import type { Hasher } from "../ports/hasher.js";

/**
 * Deterministic `Hasher` for unit tests (application code may not import `node:crypto`). Not
 * cryptographic: four FNV-1a passes with different seeds give 64 hex characters, so equal texts
 * hash equally and different texts (in practice) differ.
 */
export class FakeHasher implements Hasher {
  sha256(text: string): string {
    let out = "";
    for (const seed of [0x811c9dc5, 0x01000193, 0xdeadbeef, 0x9e3779b9]) {
      let hash = seed >>> 0;
      for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
      out += hash.toString(16).padStart(8, "0").repeat(2);
    }
    return out;
  }
}
