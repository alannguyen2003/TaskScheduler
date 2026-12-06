// 005 T007 — data-model §5: when a screen fetches again.
import type { RunSummary, ScheduleSummary } from "@sta/contracts";
import { describe, expect, it } from "vitest";
import { nextRefetchDelay, rowInProgress, runInProgress } from "./work-in-progress";

const NOW = Date.parse("2026-12-06T10:00:00.000Z");
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

const run = (overrides: Partial<RunSummary>): RunSummary => ({
  id: "0193a8f0-0000-7000-8000-000000000001",
  scheduledAt: iso(60_000),
  nextAttemptAt: iso(60_000),
  status: "pending",
  attemptCount: 0,
  result: null,
  lastError: null,
  cancelReason: null,
  createdAt: iso(-60_000),
  updatedAt: iso(-60_000),
  ...overrides,
});

const row = (overrides: Partial<ScheduleSummary>): Pick<ScheduleSummary, "lastRun" | "nextRunAt"> => ({
  lastRun: null,
  nextRunAt: null,
  ...overrides,
});

describe("runInProgress", () => {
  it("is true while running", () => {
    expect(runInProgress(run({ status: "running", nextAttemptAt: null }), NOW)).toBe(true);
  });

  it("is true for pending or retrying once nextAttemptAt is reached", () => {
    expect(runInProgress(run({ status: "pending", nextAttemptAt: iso(0) }), NOW)).toBe(true);
    expect(runInProgress(run({ status: "retrying", nextAttemptAt: iso(-1000) }), NOW)).toBe(true);
  });

  it("is false for pending in the future", () => {
    expect(runInProgress(run({ status: "pending", nextAttemptAt: iso(1000) }), NOW)).toBe(false);
  });

  it("falls back to scheduledAt when nextAttemptAt is null", () => {
    expect(runInProgress(run({ nextAttemptAt: null, scheduledAt: iso(-5) }), NOW)).toBe(true);
    expect(runInProgress(run({ nextAttemptAt: null, scheduledAt: iso(5000) }), NOW)).toBe(false);
  });

  it("is false for terminal statuses", () => {
    for (const status of ["success", "failed", "cancelled"] as const) {
      expect(runInProgress(run({ status, nextAttemptAt: iso(-1000) }), NOW)).toBe(false);
    }
  });
});

describe("rowInProgress", () => {
  const lastRun = (status: RunSummary["status"]) => ({
    id: "0193a8f0-0000-7000-8000-000000000002",
    status,
    scheduledAt: iso(-1000),
    finishedAt: null,
  });

  it("is true while the last run is running", () => {
    expect(rowInProgress(row({ lastRun: lastRun("running") }), NOW)).toBe(true);
  });

  it("is true once nextRunAt is reached", () => {
    expect(rowInProgress(row({ nextRunAt: iso(0) }), NOW)).toBe(true);
    expect(rowInProgress(row({ nextRunAt: iso(-3000) }), NOW)).toBe(true);
  });

  it("is false when nextRunAt is null or in the future and nothing runs", () => {
    expect(rowInProgress(row({ lastRun: lastRun("success") }), NOW)).toBe(false);
    expect(rowInProgress(row({ nextRunAt: iso(5000) }), NOW)).toBe(false);
  });
});

describe("nextRefetchDelay", () => {
  it("is 3000 when anything is in progress", () => {
    expect(nextRefetchDelay([iso(90_000)], true, NOW)).toBe(3000);
  });

  it("is otherwise the time to the earliest future due time plus 1000", () => {
    expect(nextRefetchDelay([iso(90_000), iso(5000), null], false, NOW)).toBe(6000);
  });

  it("ignores due times already passed when nothing is in progress", () => {
    expect(nextRefetchDelay([iso(-1000), iso(10_000)], false, NOW)).toBe(11_000);
  });

  it("is capped at one hour", () => {
    expect(nextRefetchDelay([iso(86_400_000)], false, NOW)).toBe(3_600_000);
  });

  it("is false when there is nothing to wait for", () => {
    expect(nextRefetchDelay([], false, NOW)).toBe(false);
    expect(nextRefetchDelay([null], false, NOW)).toBe(false);
  });
});
