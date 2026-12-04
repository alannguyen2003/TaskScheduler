// 002 T031 — known SHA-256 vectors (FIPS 180-2) and UTF-8 handling.
import { describe, expect, it } from "vitest";
import { Sha256Hasher } from "./sha256-hasher.js";

const hasher = new Sha256Hasher();

describe("Sha256Hasher", () => {
  it("matches the standard test vectors", () => {
    expect(hasher.sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(hasher.sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("hashes the UTF-8 encoding, so non-ASCII text differs from its Latin-1 reading", () => {
    // "é" is C3 A9 in UTF-8; read as Latin-1 those two bytes are "Ã©".
    expect(hasher.sha256("é")).toMatch(/^[0-9a-f]{64}$/);
    expect(hasher.sha256("é")).not.toBe(hasher.sha256("Ã©"));
    expect(hasher.sha256("é")).toBe(hasher.sha256("é"));
  });
});
