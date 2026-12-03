import { describe, expect, it } from "vitest";
import { isHeartbeatFresh } from "./healthcheck.js";

const NOW = 1_000_000_000;

describe("isHeartbeatFresh", () => {
  it.each([
    ["missing", undefined, false],
    ["non-numeric", "not-a-number", false],
    ["empty", "", false],
    ["19 s old", String(NOW - 19_000), true],
    ["exactly 20 s old", String(NOW - 20_000), true],
    ["21 s old", String(NOW - 21_000), false],
  ])("%s → %s", (_label, contents, expected) => {
    expect(isHeartbeatFresh(contents, NOW)).toBe(expected);
  });

  it("honours a custom maximum age", () => {
    expect(isHeartbeatFresh(String(NOW - 6_000), NOW, 5_000)).toBe(false);
  });
});
