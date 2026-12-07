import type { ScheduleDetail } from "@sta/contracts";
import { useNow } from "@/shared/hooks/use-now";
import { RelativeTime } from "@/shared/ui/relative-time";
import { Skeleton } from "@/shared/ui/skeleton";
import { Stat } from "@/shared/ui/stat";
import { StatusBadge } from "@/shared/ui/status-badge";
import { keyFigures } from "../lib/key-figures";

export interface KeyFiguresProps {
  readonly schedule: ScheduleDetail;
  readonly runsTotal: number | undefined;
}

/**
 * Next run, last run, runs and retry policy at a glance (FR-051). Rendered outside the
 * `<header>`, from `Stat` only: no definition/term roles, so the definition card's "Next run"
 * stays the only definition of that name (I-11).
 */
export function KeyFigures({ schedule, runsTotal }: KeyFiguresProps) {
  const now = useNow(30_000);
  const figures = keyFigures(schedule, runsTotal, now);
  const { nextRun, lastRun, runs, retry } = figures;
  return (
    <div role="group" aria-label="Key figures" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat
        label="Next run"
        value={
          nextRun.iso !== undefined ? (
            <RelativeTime iso={nextRun.iso} now={now} />
          ) : (
            <span className="text-base font-medium text-muted-foreground">{nextRun.text}</span>
          )
        }
      />
      <Stat
        label="Last run"
        value={
          "status" in lastRun ? (
            <StatusBadge kind="run" status={lastRun.status} />
          ) : (
            <span className="text-base font-medium text-muted-foreground">{lastRun.text}</span>
          )
        }
      />
      <Stat label="Runs" value={"loading" in runs ? <Skeleton className="mt-1 h-6 w-16" /> : runs.text} />
      <Stat label="Retry policy" value={<span className="text-base">{retry.text}</span>} />
    </div>
  );
}
