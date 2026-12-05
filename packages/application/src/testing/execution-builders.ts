import { AttemptRecord, TaskRun, type RunError, type TaskRunProps } from "@sta/domain";
import { nextTestId } from "./schedule-builders.js";

export const SAMPLE_RUN_ERROR: RunError = Object.freeze({
  code: "TEMPORARY_FAILURE",
  message: "scripted retryable failure",
  retryable: true,
});

export interface SeededExecution {
  /** The run as the repository would store it. */
  readonly run: TaskRunProps;
  /** Its attempt rows, oldest first. */
  readonly attempts: readonly AttemptRecord[];
}

export interface ExecutionSeedOptions {
  readonly runId?: string;
  readonly scheduledAt: Date;
  /**
   * The running attempt's start, or a retrying run's planned retry. Earlier attempts are 1 s
   * apart before it. Without it, attempt 1 starts at `scheduledAt` and each next one 1 s later.
   */
  readonly currentAt?: Date;
  readonly correlationId?: string;
  readonly error?: RunError;
}

/**
 * Plays a run through `count` failed attempts using the domain's own transitions, so versions,
 * attempt counts and invariants match what execution would store.
 */
function playFailures(
  scheduleId: string,
  options: ExecutionSeedOptions,
  failures: number,
): { run: TaskRun; attempts: AttemptRecord[]; at: (n: number) => Date } {
  const runId = options.runId ?? nextTestId();
  const correlationId = options.correlationId ?? "corr-test";
  const error = options.error ?? SAMPLE_RUN_ERROR;
  const base = options.scheduledAt.getTime();
  const last = options.currentAt?.getTime();
  const total = failures + 1;
  const at = (n: number) => new Date(last !== undefined ? last - (total - n) * 1000 : base + (n - 1) * 1000);

  const run = TaskRun.plan({
    id: runId,
    scheduleId,
    scheduledAt: options.scheduledAt,
    now: options.scheduledAt,
  });
  const attempts: AttemptRecord[] = [];
  for (let n = 1; n <= failures; n += 1) {
    const dueAt = run.nextAttemptAt ?? options.scheduledAt;
    run.start(n, at(n));
    const started = AttemptRecord.start({
      id: nextTestId(),
      runId,
      attemptNo: n,
      dueAt,
      startedAt: at(n),
      correlationId,
    });
    const failedAt = new Date(at(n).getTime() + 100);
    run.scheduleRetry(error, at(n + 1), failedAt);
    attempts.push(AttemptRecord.finish(started, { at: failedAt, outcome: "failed", error }));
  }
  return { run, attempts, at };
}

/** A `retrying` run after `failedAttempts` failed attempts, its next attempt due one second later. */
export function buildRetryingRun(
  scheduleId: string,
  options: ExecutionSeedOptions & { readonly failedAttempts?: number },
): SeededExecution {
  const { run, attempts } = playFailures(scheduleId, options, options.failedAttempts ?? 1);
  return { run: run.snapshot(), attempts };
}

/** A `running` run on attempt `attemptNo` (earlier attempts failed), with its open attempt row. */
export function buildRunningRun(
  scheduleId: string,
  options: ExecutionSeedOptions & { readonly attemptNo?: number },
): SeededExecution {
  const attemptNo = options.attemptNo ?? 1;
  const { run, attempts, at } = playFailures(scheduleId, options, attemptNo - 1);
  const dueAt = run.nextAttemptAt ?? options.scheduledAt;
  run.start(attemptNo, at(attemptNo));
  const open = AttemptRecord.start({
    id: nextTestId(),
    runId: run.id,
    attemptNo,
    dueAt,
    startedAt: at(attemptNo),
    correlationId: options.correlationId ?? "corr-test",
  });
  return { run: run.snapshot(), attempts: [...attempts, open] };
}
