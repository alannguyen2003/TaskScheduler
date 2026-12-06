import type { RunSummary, RunView, ScheduleDetail, ScheduleSummary } from "@sta/contracts";

// Contract-shaped test data. Ids are valid UUIDv7s, so the contracts schemas accept them.

export const uuid = (n: number) => `0193a8f0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export function summary(overrides: Partial<ScheduleSummary> = {}): ScheduleSummary {
  return {
    id: uuid(1),
    type: "EMAIL",
    status: "active",
    timing: { kind: "once", scheduleAt: "2026-12-06T12:00:00.000Z" },
    source: null,
    idempotencyKey: null,
    maxAttempts: 3,
    timeoutMs: 15_000,
    createdAt: "2026-12-06T09:00:00.000Z",
    updatedAt: "2026-12-06T09:00:00.000Z",
    nextRunAt: null,
    lastRun: null,
    ...overrides,
  };
}

export function page<T>(items: T[], overrides: { page?: number; pageSize?: number; total?: number } = {}) {
  return { items, page: 1, pageSize: 20, total: items.length, ...overrides };
}

export function runSummary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    id: uuid(101),
    scheduledAt: "2026-12-06T12:00:00.000Z",
    nextAttemptAt: "2026-12-06T12:00:00.000Z",
    status: "pending",
    attemptCount: 0,
    result: null,
    lastError: null,
    cancelReason: null,
    createdAt: "2026-12-06T09:00:00.000Z",
    updatedAt: "2026-12-06T09:00:00.000Z",
    ...overrides,
  };
}

export function runView(overrides: Partial<RunView> = {}): RunView {
  return { ...runSummary(overrides), attempts: [], ...overrides };
}

export const SAMPLE_EMAIL_PAYLOAD = {
  to: ["ops@example.test"],
  cc: [],
  bcc: [],
  subject: "Daily report",
  body: "Hello",
  isHtml: false,
};

export function detail(overrides: Partial<ScheduleDetail> = {}): ScheduleDetail {
  return { ...summary(overrides), payload: SAMPLE_EMAIL_PAYLOAD, latestRuns: [], ...overrides };
}

/** One valid success result per task type (contracts TaskResultSchemas). */
export const SAMPLE_RESULTS = {
  FILE_READ: {
    path: "in/customers.csv",
    sizeBytes: 1234,
    mimeType: "text/csv",
    lineCount: 3,
    sha256: "a".repeat(64),
    preview: "id,name\n1,Ada",
  },
  FILE_IMPORT: {
    total: 2,
    succeeded: 1,
    failed: 1,
    rowsImported: 10,
    files: [
      { ref: `upl_${"b".repeat(32)}`, status: "imported", rows: 10 },
      {
        ref: "data/broken.json",
        status: "failed",
        error: { code: "PARSE_ERROR", message: "Unexpected token" },
      },
    ],
  },
  FORM_FILL: { output: { customer: "Ada", amount: 42 } },
  EMAIL: { messageId: "<abc123@mail.test>", accepted: ["ops@example.test"], rejected: ["bad@example.test"] },
} as const;
