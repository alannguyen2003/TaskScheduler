// 003 T008 — attempt records: start and finish (data-model §1.5, FR-012, invariant I8).
import { describe, expect, it } from "vitest";
import { InvalidStateTransitionError } from "./errors.js";
import { AttemptRecord } from "./run-attempt.js";

const dueAt = new Date("2026-12-04T10:00:00.000Z");
const startedAt = new Date("2026-12-04T10:00:00.250Z");
const finishedAt = new Date("2026-12-04T10:00:03.000Z");

const started = () =>
  AttemptRecord.start({
    id: "att-1",
    runId: "run-1",
    attemptNo: 2,
    dueAt,
    startedAt,
    correlationId: "corr-a",
  });

describe("AttemptRecord", () => {
  it("starts an attempt as running, with its delay", () => {
    expect(started()).toEqual({
      id: "att-1",
      runId: "run-1",
      attemptNo: 2,
      dueAt,
      startedAt,
      finishedAt: null,
      lagMs: 250,
      outcome: "running",
      errorCode: null,
      errorMessage: null,
      correlationId: "corr-a",
    });
  });

  it("records a negative delay as is (clock differences between hosts)", () => {
    const early = AttemptRecord.start({
      id: "att-1",
      runId: "run-1",
      attemptNo: 1,
      dueAt,
      startedAt: new Date(dueAt.getTime() - 40),
      correlationId: "corr-a",
    });
    expect(early.lagMs).toBe(-40);
  });

  it("finishes with success", () => {
    expect(AttemptRecord.finish(started(), { at: finishedAt, outcome: "success" })).toMatchObject({
      outcome: "success",
      finishedAt,
      errorCode: null,
      errorMessage: null,
    });
  });

  it.each(["failed", "timeout", "stalled"] as const)("finishes with %s and its error", (outcome) => {
    const finished = AttemptRecord.finish(started(), {
      at: finishedAt,
      outcome,
      error: { code: "E_X", message: "went wrong" },
    });

    expect(finished).toMatchObject({ outcome, finishedAt, errorCode: "E_X", errorMessage: "went wrong" });
  });

  it("refuses to finish an attempt twice", () => {
    const finished = AttemptRecord.finish(started(), { at: finishedAt, outcome: "success" });

    expect(() => AttemptRecord.finish(finished, { at: finishedAt, outcome: "success" })).toThrow(
      InvalidStateTransitionError,
    );
  });

  it("never finishes before it started (I8), even when the finishing host's clock is behind", () => {
    const finished = AttemptRecord.finish(started(), {
      at: new Date(startedAt.getTime() - 500),
      outcome: "stalled",
      error: { code: "RUN_STALLED", message: "stalled" },
    });

    expect(finished.finishedAt).toEqual(startedAt);
  });

  it("does not change the attempt it was given", () => {
    const attempt = started();
    AttemptRecord.finish(attempt, { at: finishedAt, outcome: "success" });

    expect(attempt.outcome).toBe("running");
  });
});
