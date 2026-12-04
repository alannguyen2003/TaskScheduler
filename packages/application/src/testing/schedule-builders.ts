import {
  ExecutionSettings,
  IdempotencyKey,
  RequestFingerprint,
  Schedule,
  SourceName,
  TaskPayload,
  TaskRun,
  Timing,
  type JsonObject,
  type RunStatus,
  type TaskRunProps,
  type TaskType,
} from "@sta/domain";

let counter = 0;

/** A fresh, valid, time-ordered UUID for tests (unique within the process). */
export function nextTestId(): string {
  counter += 1;
  return `0193a3f2-0000-7000-8000-${counter.toString(16).padStart(12, "0")}`;
}

export const SAMPLE_PAYLOADS: Readonly<Record<TaskType, JsonObject>> = {
  FILE_READ: { path: "reports/a.csv", encoding: "utf8", previewChars: 500 },
  FILE_IMPORT: { files: [{ path: "in/a.csv" }], format: "auto" },
  FORM_FILL: {
    template: { fields: [{ key: "name", type: "string", required: true }], output: { hello: "{{name}}" } },
    data: { name: "A" },
  },
  EMAIL: { to: ["ops@example.test"], cc: [], bcc: [], subject: "Hi", body: "x", isHtml: false },
};

export interface BuildScheduleOptions {
  readonly id?: string;
  readonly runId?: string;
  readonly type?: TaskType;
  readonly payload?: JsonObject;
  /** `once` at `firstDueAt` by default. */
  readonly cron?: { readonly expr: string; readonly timezone: string };
  readonly key?: string | null;
  readonly fingerprint?: string;
  readonly source?: string | null;
  readonly correlationId?: string;
  readonly maxAttempts?: number;
  readonly timeoutMs?: number;
  readonly now?: Date;
  readonly firstDueAt?: Date;
}

/** A valid new schedule and its first run, as `Schedule.create` makes them. */
export function buildSchedule(options: BuildScheduleOptions = {}): { schedule: Schedule; run: TaskRun } {
  const now = options.now ?? new Date("2026-12-04T10:00:00.000Z");
  const firstDueAt = options.firstDueAt ?? new Date(now.getTime() + 3_600_000);
  const type = options.type ?? "EMAIL";
  const key = options.key ?? null;
  const { schedule, change } = Schedule.create({
    id: options.id ?? nextTestId(),
    runId: options.runId ?? nextTestId(),
    payload: TaskPayload.of(type, options.payload ?? SAMPLE_PAYLOADS[type], { maxImportFiles: 20 }),
    timing: options.cron ? Timing.cron(options.cron.expr, options.cron.timezone) : Timing.once(firstDueAt),
    settings: ExecutionSettings.of(options.maxAttempts ?? 3, options.timeoutMs ?? 15_000),
    idempotency:
      key === null
        ? null
        : {
            key: IdempotencyKey.of(key),
            fingerprint: RequestFingerprint.of(options.fingerprint ?? "0".repeat(64)),
          },
    source: options.source ? SourceName.of(options.source) : null,
    originCorrelationId: options.correlationId ?? "corr-test",
    firstDueAt,
    now,
  });
  const run = change.newRuns[0];
  if (!run) throw new Error("Schedule.create produced no run");
  return { schedule, run };
}

/** Run props in any status, for seeding read-side tests (runs as feature 003 would leave them). */
export function buildRunProps(
  scheduleId: string,
  scheduledAt: Date,
  status: RunStatus,
  overrides: Partial<TaskRunProps> = {},
): TaskRunProps {
  const open = status === "pending" || status === "retrying";
  return {
    ...TaskRun.plan({ id: nextTestId(), scheduleId, scheduledAt, now: scheduledAt }).snapshot(),
    status,
    nextAttemptAt: open ? scheduledAt : null,
    cancelReason: status === "cancelled" ? "USER_CANCELLED" : null,
    ...overrides,
  };
}
