// 006 T065 — push result figures (data-model §3.5), built on the 005 `summarize`.
import { describe, expect, it } from "vitest";
import { resultFigures, summarize, type PushAnswer, type PushOutcome } from "./simulation";

const answer = (index: number, outcome: PushOutcome, scheduleId?: string): PushAnswer => ({
  index,
  httpStatus: outcome === "created" ? 202 : outcome === "replayed" ? 200 : outcome === "conflict" ? 409 : 500,
  outcome,
  ...(scheduleId !== undefined ? { scheduleId } : {}),
  correlationId: `corr-${index}`,
});

describe("resultFigures", () => {
  it("reads a held run of 5 as 1 created, 4 replayed, passed", () => {
    const summary = summarize([
      answer(1, "created", "s-1"),
      ...[2, 3, 4, 5].map((index) => answer(index, "replayed", "s-1")),
    ]);

    expect(resultFigures(summary)).toEqual({
      sent: 5,
      created: 1,
      replayed: 4,
      errors: 0,
      conflicts: 0,
      expected: "Expected: 1 created, 4 replayed",
      passed: true,
    });
  });

  it("counts conflicts among the errors and passes only when the guarantee held", () => {
    const summary = summarize([
      answer(1, "created", "s-1"),
      answer(2, "created", "s-2"),
      answer(3, "conflict"),
      answer(4, "conflict"),
      answer(5, "error"),
    ]);
    const figures = resultFigures(summary);

    expect(figures.errors).toBe(3);
    expect(figures.conflicts).toBe(2);
    expect(figures.passed).toBe(summary.guaranteeHeld);
    expect(figures.passed).toBe(false);
  });
});
