import type { RunStatus, ScheduleDetail } from "@sta/contracts";
import { formatRelative } from "@/shared/lib/time";

// The detail key figures (006 data-model §3.4), from the loaded schedule and the runs total only.
// No text here may equal a definition row's text ("5", "20 000 ms", the id …), so the
// definition card stays the only place those exact strings appear (I-11).

export interface KeyFigures {
  readonly nextRun: { readonly text: string; readonly iso?: string };
  readonly lastRun: { readonly status: RunStatus } | { readonly text: string };
  readonly runs: { readonly text: string } | { readonly loading: true };
  readonly retry: { readonly text: string };
}

/** Milliseconds as plain seconds: 20000 → "20", 1500 → "1.5". */
const seconds = (ms: number) => {
  const value = ms / 1000;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

export function keyFigures(schedule: ScheduleDetail, runsTotal: number | undefined, now: Date): KeyFigures {
  const latest = schedule.latestRuns[0];
  return {
    nextRun:
      schedule.nextRunAt === null
        ? { text: "No upcoming run" }
        : { text: formatRelative(schedule.nextRunAt, now), iso: schedule.nextRunAt },
    lastRun: latest === undefined ? { text: "No run yet" } : { status: latest.status },
    runs:
      runsTotal === undefined ? { loading: true } : { text: `${runsTotal} run${runsTotal === 1 ? "" : "s"}` },
    retry: { text: `${schedule.maxAttempts} attempts · ${seconds(schedule.timeoutMs)} s timeout` },
  };
}
