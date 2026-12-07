import { ScheduleStatus } from "@sta/contracts";
import { scheduleStatusLabel } from "@/shared/lib/labels";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import type { ListChange } from "../lib/list-params";

export interface StatusToggleProps {
  readonly value: ScheduleStatus | undefined;
  readonly onChange: (change: ListChange) => void;
}

const OPTIONS: readonly { status: ScheduleStatus | undefined; label: string }[] = [
  { status: undefined, label: "All" },
  ...ScheduleStatus.options.map((status) => ({ status, label: scheduleStatusLabel(status).text })),
];

/**
 * The quick status filter (006 research R4): a group of pressed buttons, not ARIA tabs. Each one
 * writes `status` exactly as the Status select does. The group is never named "Status" (I-4).
 */
export function StatusToggle({ value, onChange }: StatusToggleProps) {
  return (
    <div className="max-w-full overflow-x-auto">
      <div
        role="group"
        aria-label="Filter by status"
        className="inline-flex gap-1 rounded-md border border-border bg-surface-muted p-1"
      >
        {OPTIONS.map((option) => {
          const pressed = option.status === value;
          return (
            <Button
              key={option.label}
              variant="ghost"
              size="sm"
              aria-pressed={pressed}
              onClick={() => onChange({ status: option.status })}
              className={cn(
                "rounded-sm px-3",
                pressed
                  ? "bg-surface font-semibold text-foreground shadow-card hover:bg-surface"
                  : "text-muted-foreground hover:bg-surface/70 hover:text-foreground",
              )}
            >
              {option.label}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
