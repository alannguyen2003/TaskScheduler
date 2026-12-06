import type { LastRun, RunSummary } from "@sta/contracts";

// The one "work in progress" rule (data-model §5, research R9, FR-008). `now` is a parameter so
// tests need no global clock.

/** Polling interval while something is in progress: a change shows within 5 s (SC-004). */
export const IN_PROGRESS_INTERVAL_MS = 3000;
/** The single wake-up lands this long after the due time, so the run has been picked up. */
export const WAKE_UP_SLACK_MS = 1000;
/** A far-away due time is re-evaluated after at most this long. */
export const MAX_WAKE_UP_MS = 3_600_000;

type RunLike = Pick<RunSummary, "status" | "nextAttemptAt" | "scheduledAt">;

/** The time a pending or retrying run becomes due, or `null` for any other status. */
export function runDueAt(run: RunLike): string | null {
  if (run.status !== "pending" && run.status !== "retrying") return null;
  return run.nextAttemptAt ?? run.scheduledAt;
}

/** `running`, or `pending`/`retrying` with its due time reached. */
export function runInProgress(run: RunLike, now: number): boolean {
  if (run.status === "running") return true;
  const due = runDueAt(run);
  return due !== null && Date.parse(due) <= now;
}

/** A list row: its last run is running, or its next run time is reached. */
export function rowInProgress(
  row: { readonly lastRun: Pick<NonNullable<LastRun>, "status"> | null; readonly nextRunAt: string | null },
  now: number,
): boolean {
  if (row.lastRun?.status === "running") return true;
  return row.nextRunAt !== null && Date.parse(row.nextRunAt) <= now;
}

/**
 * When to fetch again: every 3 s while anything is in progress; otherwise one wake-up 1 s after
 * the earliest future due time (capped at 1 h); otherwise never (`false`).
 */
export function nextRefetchDelay(
  dues: readonly (string | null)[],
  inProgress: boolean,
  now: number,
): number | false {
  if (inProgress) return IN_PROGRESS_INTERVAL_MS;
  let earliest = Number.POSITIVE_INFINITY;
  for (const due of dues) {
    if (due === null) continue;
    const at = Date.parse(due);
    if (at > now && at < earliest) earliest = at;
  }
  if (earliest === Number.POSITIVE_INFINITY) return false;
  return Math.min(earliest - now + WAKE_UP_SLACK_MS, MAX_WAKE_UP_MS);
}
