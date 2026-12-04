// 002 T017 — response schemas match contracts/http-api.openapi.yaml.
import { describe, expect, it } from "vitest";
import {
  RunViewPageSchema,
  ScheduleDetailSchema,
  ScheduleSummaryPageSchema,
  ScheduleSummarySchema,
} from "./responses.js";

const summary = {
  id: "0193a3f2-6c1e-7a4b-9f00-1c2d3e4f5a6b",
  type: "EMAIL",
  status: "active",
  timing: { kind: "cron", cronExpr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh" },
  source: "erp",
  idempotencyKey: "erp-1",
  maxAttempts: 3,
  timeoutMs: 15000,
  createdAt: "2026-12-04T10:00:00.000Z",
  updatedAt: "2026-12-04T10:00:00.000Z",
  nextRunAt: "2026-12-07T01:00:00.000Z",
  lastRun: null,
};

const run = {
  id: "0193a3f2-6c1e-7a4b-9f00-1c2d3e4f5a6c",
  scheduledAt: "2026-12-07T01:00:00.000Z",
  nextAttemptAt: "2026-12-07T01:00:00.000Z",
  status: "pending",
  attemptCount: 0,
  result: null,
  lastError: null,
  cancelReason: null,
  createdAt: "2026-12-04T10:00:00.000Z",
  updatedAt: "2026-12-04T10:00:00.000Z",
};

describe("ScheduleSummarySchema", () => {
  it("accepts a cron summary and a one-off summary with a last run", () => {
    expect(ScheduleSummarySchema.parse(summary)).toEqual(summary);

    const once = {
      ...summary,
      timing: { kind: "once", scheduleAt: "2026-12-05T01:00:00.000Z" },
      source: null,
      idempotencyKey: null,
      nextRunAt: null,
      lastRun: { id: run.id, status: "cancelled", scheduledAt: run.scheduledAt, finishedAt: null },
    };
    expect(ScheduleSummarySchema.safeParse(once).success).toBe(true);
  });

  it("requires every field, including the nullable ones, and refuses extras", () => {
    const { lastRun: _omitted, ...missing } = summary;
    expect(ScheduleSummarySchema.safeParse(missing).success).toBe(false);
    expect(ScheduleSummarySchema.safeParse({ ...summary, payload: {} }).success).toBe(false);
  });

  it("requires UTC timestamps", () => {
    expect(
      ScheduleSummarySchema.safeParse({ ...summary, createdAt: "2026-12-04T17:00:00+07:00" }).success,
    ).toBe(false);
  });

  it("refuses a timezone on a one-off timing", () => {
    const bad = { ...summary, timing: { kind: "once", scheduleAt: summary.createdAt, timezone: "UTC" } };
    expect(ScheduleSummarySchema.safeParse(bad).success).toBe(false);
  });
});

describe("ScheduleDetailSchema", () => {
  it("adds the payload and at most five latest runs", () => {
    const detail = { ...summary, payload: { to: ["a@example.test"] }, latestRuns: [run] };
    expect(ScheduleDetailSchema.safeParse(detail).success).toBe(true);
    expect(ScheduleDetailSchema.safeParse({ ...detail, latestRuns: Array(6).fill(run) }).success).toBe(false);
  });
});

describe("page schemas", () => {
  it("wrap items with paging metadata", () => {
    expect(
      ScheduleSummaryPageSchema.safeParse({ items: [summary], page: 1, pageSize: 20, total: 1 }).success,
    ).toBe(true);
    expect(
      RunViewPageSchema.safeParse({ items: [{ ...run, attempts: [] }], page: 3, pageSize: 20, total: 1 })
        .success,
    ).toBe(true);
    expect(ScheduleSummaryPageSchema.safeParse({ items: [], page: 0, pageSize: 20, total: 0 }).success).toBe(
      false,
    );
  });

  it("validates attempts inside a run view", () => {
    const attempt = {
      attemptNo: 1,
      dueAt: run.scheduledAt,
      startedAt: run.scheduledAt,
      finishedAt: null,
      lagMs: 12,
      outcome: "running",
      errorCode: null,
      correlationId: "corr-1",
    };
    const page = { items: [{ ...run, attempts: [attempt] }], page: 1, pageSize: 20, total: 1 };
    expect(RunViewPageSchema.safeParse(page).success).toBe(true);
  });
});
