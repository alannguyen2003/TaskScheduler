// 002 T046/T060 — presenters produce bodies that satisfy the contracts response schemas.
import type { RunView, ScheduleDetail, ScheduleSummary } from "@sta/application";
import {
  RunViewPageSchema,
  ScheduleDetailSchema,
  ScheduleSummaryPageSchema,
  ScheduleSummarySchema,
} from "@sta/contracts";
import { describe, expect, it } from "vitest";
import { presentDetail, presentPage, presentRunView, presentSummary } from "./presenters.js";

const at = (iso: string) => new Date(iso);
const id = (n: number) => `0193a3f2-0000-7000-8000-${n.toString().padStart(12, "0")}`;

const summary: ScheduleSummary = {
  id: id(1),
  type: "EMAIL",
  status: "active",
  timing: { kind: "once", scheduleAt: at("2026-12-05T01:00:00Z") },
  source: "erp",
  idempotencyKey: "erp-1",
  maxAttempts: 3,
  timeoutMs: 15_000,
  createdAt: at("2026-12-04T10:00:00Z"),
  updatedAt: at("2026-12-04T10:00:00Z"),
  nextRunAt: at("2026-12-05T01:00:00Z"),
  lastRun: { id: id(9), status: "cancelled", scheduledAt: at("2026-12-01T01:00:00Z"), finishedAt: null },
};

const run: RunView = {
  id: id(2),
  scheduledAt: at("2026-12-05T01:00:00Z"),
  nextAttemptAt: null,
  status: "failed",
  attemptCount: 1,
  result: { rows: 3 },
  lastError: { code: "E_IO", message: "disk", retryable: false },
  cancelReason: null,
  createdAt: at("2026-12-04T10:00:00Z"),
  updatedAt: at("2026-12-05T01:00:05Z"),
  attempts: [
    {
      attemptNo: 1,
      dueAt: at("2026-12-05T01:00:00Z"),
      startedAt: at("2026-12-05T01:00:01Z"),
      finishedAt: at("2026-12-05T01:00:05Z"),
      lagMs: 1000,
      outcome: "failed",
      errorCode: "E_IO",
      correlationId: "corr-1",
    },
  ],
};

describe("presenters", () => {
  it("present a summary as ISO-8601 UTC strings that pass the contracts schema", () => {
    const body = presentSummary(summary);

    expect(ScheduleSummarySchema.parse(body)).toEqual(body);
    expect(body).toMatchObject({
      timing: { kind: "once", scheduleAt: "2026-12-05T01:00:00.000Z" },
      nextRunAt: "2026-12-05T01:00:00.000Z",
      lastRun: { finishedAt: null },
    });
  });

  it("present a cron summary without a next run", () => {
    const body = presentSummary({
      ...summary,
      timing: { kind: "cron", cronExpr: "0 8 * * *", timezone: "UTC" },
      nextRunAt: null,
      lastRun: null,
    });
    expect(ScheduleSummarySchema.parse(body).timing).toEqual({
      kind: "cron",
      cronExpr: "0 8 * * *",
      timezone: "UTC",
    });
  });

  it("present a detail with its payload and latest runs", () => {
    const detail: ScheduleDetail = { ...summary, payload: { to: ["a@example.test"] }, latestRuns: [run] };
    const body = presentDetail(detail);

    expect(ScheduleDetailSchema.parse(body)).toEqual(body);
    expect(body.latestRuns[0]).not.toHaveProperty("attempts");
  });

  it("present pages of summaries and runs", () => {
    const summaries = presentPage({ items: [summary], page: 2, pageSize: 20, total: 21 }, presentSummary);
    const runs = presentPage({ items: [run], page: 1, pageSize: 20, total: 1 }, presentRunView);

    expect(ScheduleSummaryPageSchema.parse(summaries).total).toBe(21);
    expect(RunViewPageSchema.parse(runs).items[0]?.attempts[0]?.finishedAt).toBe("2026-12-05T01:00:05.000Z");
  });
});
