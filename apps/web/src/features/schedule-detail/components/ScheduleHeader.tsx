import type { ScheduleSummary } from "@sta/contracts";
import type { ReactNode } from "react";
import { taskTypeLabel } from "@/shared/lib/labels";
import { CopyButton } from "@/shared/ui/copy-button";
import { StatusBadge } from "@/shared/ui/status-badge";

export interface ScheduleHeaderProps {
  readonly schedule: Pick<ScheduleSummary, "id" | "type" | "status">;
  readonly actions?: ReactNode;
}

/** Id (copyable), type and status badge, with the lifecycle actions beside them. */
export function ScheduleHeader({ schedule, actions }: ScheduleHeaderProps) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">{taskTypeLabel(schedule.type)} schedule</h1>
          <StatusBadge kind="schedule" status={schedule.status} />
        </div>
        <div className="flex items-center gap-1 text-xs text-neutral-500">
          <span className="font-mono">{schedule.id}</span>
          <CopyButton value={schedule.id} label="schedule id" />
        </div>
      </div>
      {actions}
    </header>
  );
}
