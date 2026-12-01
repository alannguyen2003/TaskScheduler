import { describe, expect, it } from "vitest";
import { UuidV7IdGenerator } from "./uuid-v7-id-generator.js";

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("UuidV7IdGenerator", () => {
  it("produces UUID v7 strings", () => {
    expect(new UuidV7IdGenerator().next()).toMatch(UUID_V7);
  });

  it("produces unique ids that sort in creation order", () => {
    const ids = new UuidV7IdGenerator();
    const generated = Array.from({ length: 500 }, () => ids.next());

    expect(new Set(generated).size).toBe(generated.length);
    expect([...generated].sort()).toEqual(generated);
  });
});
