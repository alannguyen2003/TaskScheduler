import { CircleCheck, CircleX } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { Stat } from "@/shared/ui/stat";
import { resultFigures, verdictOf, type SimulationSummary as Summary } from "../lib/simulation";

/**
 * The figures, the expected outcome with a pass mark, then the 005 count line and verdict, each
 * as its own element with unchanged text (contracts/web-ui.md §5.4, 006 R11, I-15).
 */
export function SimulationSummary({ summary, pending }: Readonly<{ summary: Summary; pending: boolean }>) {
  const figures = resultFigures(summary);
  return (
    <div className="flex flex-col gap-3" role="status" aria-live="polite">
      <div role="group" aria-label="Result figures" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Sent" value={figures.sent} />
        <Stat label="Created" value={figures.created} />
        <Stat label="Replayed" value={figures.replayed} />
        <Stat
          label="Errors"
          value={figures.errors}
          tone={figures.errors > 0 ? "danger" : "default"}
          caption={figures.conflicts > 0 ? `incl. ${figures.conflicts} conflicts` : undefined}
        />
      </div>
      {!pending && (
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border p-3 text-sm",
            figures.passed
              ? "border-success-border bg-success-bg text-success-fg"
              : "border-danger-border bg-danger-bg text-danger-fg",
          )}
        >
          <span className="flex items-center gap-1.5 font-semibold">
            {figures.passed ? (
              <CircleCheck className="size-4" aria-hidden />
            ) : (
              <CircleX className="size-4" aria-hidden />
            )}
            {figures.passed ? "Passed" : "Not passed"}
          </span>
          <span>{figures.expected}</span>
        </div>
      )}
      <p className="text-sm text-muted-foreground tabular-nums">
        Sent {summary.sent} · Created {summary.created} · Replayed {summary.replayed} · Conflict{" "}
        {summary.conflict} · Error {summary.error} · Distinct schedules {summary.distinctSchedules}
      </p>
      {!pending && (
        <p
          className={cn(
            "text-sm font-semibold",
            summary.guaranteeHeld ? "text-success-fg" : "text-danger-fg",
          )}
        >
          {verdictOf(summary)}
        </p>
      )}
    </div>
  );
}
