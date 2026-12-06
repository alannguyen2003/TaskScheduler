// 005 T008 — data-model §6, FR-006: every status has a text label and a tone.
import { AttemptOutcome, CancelReason, RunStatus, ScheduleStatus, TaskType } from "@sta/contracts";
import { describe, expect, it } from "vitest";
import {
  attemptOutcomeLabel,
  cancelReasonLabel,
  runStatusLabel,
  scheduleStatusLabel,
  taskTypeLabel,
} from "./labels";

describe("labels", () => {
  it("gives every schedule status, run status and attempt outcome a label and a tone", () => {
    for (const [values, fn] of [
      [ScheduleStatus.options, scheduleStatusLabel],
      [RunStatus.options, runStatusLabel],
      [AttemptOutcome.options, attemptOutcomeLabel],
    ] as const) {
      for (const value of values) {
        const label = (fn as (v: string) => { text: string; tone: string })(value);
        expect(label.text.length, value).toBeGreaterThan(0);
        expect(["success", "warning", "destructive", "outline", "info"]).toContain(label.tone);
      }
    }
  });

  it("names every task type", () => {
    expect(TaskType.options.map(taskTypeLabel)).toEqual(["File read", "File import", "Form fill", "Email"]);
  });

  it("gives the four cancel reasons their plain-words text", () => {
    expect(CancelReason.options.map(cancelReasonLabel)).toEqual([
      "Cancelled by the user",
      "Held by a pause, then replaced by the next occurrence",
      "Skipped: the previous run was still running",
      "Skipped: the system was down at the planned time",
    ]);
  });
});
