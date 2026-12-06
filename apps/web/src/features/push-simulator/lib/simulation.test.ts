// 005 T072 — data-model §7: outcomes come only from the answer (FR-056); the summary and verdict.
import { IDEMPOTENT_REPLAYED_HEADER } from "@sta/contracts";
import { describe, expect, it } from "vitest";
import { deriveOutcome, summarize, verdictOf, type PushAnswer } from "./simulation";

const replayed = new Headers({ [IDEMPOTENT_REPLAYED_HEADER]: "true" });
const notReplayed = new Headers({ [IDEMPOTENT_REPLAYED_HEADER]: "false" });

describe("deriveOutcome", () => {
  it.each([
    ["202", 202, notReplayed, undefined, "created"],
    ["200 + replayed", 200, replayed, undefined, "replayed"],
    ["200 without the header", 200, new Headers(), undefined, "error"],
    ["200 with replayed false", 200, notReplayed, undefined, "error"],
    ["409 conflict", 409, null, "IDEMPOTENCY_KEY_CONFLICT", "conflict"],
    ["409 other code", 409, null, "INVALID_STATE_TRANSITION", "error"],
    ["400", 400, null, "VALIDATION_ERROR", "error"],
    ["500", 500, null, "INTERNAL_ERROR", "error"],
    ["no answer", 0, null, "NETWORK_ERROR", "error"],
  ] as const)("%s → %s", (_name, status, headers, code, outcome) => {
    expect(deriveOutcome(status, headers, code)).toBe(outcome);
  });
});

const answer = (index: number, outcome: PushAnswer["outcome"], scheduleId?: string): PushAnswer => ({
  index,
  httpStatus: outcome === "created" ? 202 : outcome === "replayed" ? 200 : 409,
  outcome,
  correlationId: `c-${index}`,
  ...(scheduleId !== undefined ? { scheduleId } : {}),
});

describe("summarize", () => {
  it("counts outcomes and distinct schedules; one created + replays of it holds", () => {
    const summary = summarize([
      answer(1, "created", "s1"),
      answer(2, "replayed", "s1"),
      answer(3, "replayed", "s1"),
    ]);
    expect(summary).toEqual({
      sent: 3,
      created: 1,
      replayed: 2,
      conflict: 0,
      error: 0,
      distinctSchedules: 1,
      guaranteeHeld: true,
    });
    expect(verdictOf(summary)).toBe("Idempotency held: one schedule for this key");
  });

  it("does not hold with two created, or replays naming two schedules", () => {
    expect(summarize([answer(1, "created", "s1"), answer(2, "created", "s2")]).guaranteeHeld).toBe(false);
    const split = summarize([answer(1, "replayed", "s1"), answer(2, "replayed", "s2")]);
    expect(split).toMatchObject({ distinctSchedules: 2, guaranteeHeld: false });
    expect(verdictOf(split)).toBe("Idempotency NOT held");
  });

  it("holds with no schedule created when every answer is a conflict or an error", () => {
    const summary = summarize([answer(1, "conflict"), { ...answer(2, "error"), httpStatus: 0 }]);
    expect(summary).toMatchObject({
      created: 0,
      conflict: 1,
      error: 1,
      distinctSchedules: 0,
      guaranteeHeld: true,
    });
    expect(verdictOf(summary)).toBe("Idempotency held: no schedule created");
  });
});
