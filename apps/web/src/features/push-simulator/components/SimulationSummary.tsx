import { cn } from "@/shared/lib/utils";
import { verdictOf, type SimulationSummary as Summary } from "../lib/simulation";

/** The counts and the verdict (contracts/web-ui.md §5.4). */
export function SimulationSummary({ summary, pending }: { summary: Summary; pending: boolean }) {
  return (
    <div className="grid gap-1" role="status" aria-live="polite">
      <p className="text-sm tabular-nums">
        Sent {summary.sent} · Created {summary.created} · Replayed {summary.replayed} · Conflict{" "}
        {summary.conflict} · Error {summary.error} · Distinct schedules {summary.distinctSchedules}
      </p>
      {!pending && (
        <p
          className={cn("text-sm font-semibold", summary.guaranteeHeld ? "text-emerald-800" : "text-red-700")}
        >
          {verdictOf(summary)}
        </p>
      )}
    </div>
  );
}
