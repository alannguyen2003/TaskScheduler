// 005 T033 — data-model §6 (display only; the server's 409 stays final).
import { describe, expect, it } from "vitest";
import { actionsFor } from "./action-availability";

describe("actionsFor", () => {
  it.each([
    ["active", { pause: true, resume: false, cancel: true }],
    ["paused", { pause: false, resume: true, cancel: true }],
    ["cancelled", { pause: false, resume: false, cancel: false }],
    ["completed", { pause: false, resume: false, cancel: false }],
  ] as const)("%s → %j", (status, expected) => {
    expect(actionsFor(status)).toEqual(expected);
  });
});
