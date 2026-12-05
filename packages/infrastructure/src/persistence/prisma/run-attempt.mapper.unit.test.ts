import { AttemptRecord } from "@sta/domain";
import { describe, expect, it } from "vitest";
import type { RunAttempt as AttemptRow } from "./generated/client.js";
import { attemptFinishChanges, attemptFromRow, attemptToRow } from "./run-attempt.mapper.js";

const started = AttemptRecord.start({
  id: "0193a3f2-0000-7000-8000-00000000a001",
  runId: "0193a3f2-0000-7000-8000-00000000b001",
  attemptNo: 2,
  dueAt: new Date("2026-12-04T10:00:00.000Z"),
  startedAt: new Date("2026-12-04T10:00:00.120Z"),
  correlationId: "corr-1",
});
const failed = AttemptRecord.finish(started, {
  at: new Date("2026-12-04T10:00:01.000Z"),
  outcome: "timeout",
  error: { code: "TASK_TIMEOUT", message: "timed out after 1000 ms" },
});

describe("run-attempt.mapper", () => {
  it("round-trips a running attempt", () => {
    const row = attemptToRow(started) as AttemptRow;

    expect(row).toMatchObject({ lagMs: 120, outcome: "running", finishedAt: null, errorCode: null });
    expect(attemptFromRow(row)).toEqual(started);
  });

  it("round-trips a finished attempt with its error", () => {
    expect(attemptFromRow(attemptToRow(failed) as AttemptRow)).toEqual(failed);
  });

  it("updates only what finishing changes", () => {
    expect(attemptFinishChanges(failed)).toEqual({
      finishedAt: new Date("2026-12-04T10:00:01.000Z"),
      outcome: "timeout",
      errorCode: "TASK_TIMEOUT",
      errorMessage: "timed out after 1000 ms",
    });
  });
});
