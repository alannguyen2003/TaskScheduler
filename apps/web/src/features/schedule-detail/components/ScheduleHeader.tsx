import type { ScheduleSummary } from "@sta/contracts";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { taskTypeLabel } from "@/shared/lib/labels";
import { buttonVariants } from "@/shared/ui/button";
import { CopyButton } from "@/shared/ui/copy-button";
import { Breadcrumb } from "@/shared/ui/page-header";
import { StatusBadge } from "@/shared/ui/status-badge";
import { TaskTypeIcon } from "@/shared/ui/task-type-icon";

export interface ScheduleHeaderProps {
  readonly schedule: Pick<ScheduleSummary, "id" | "type" | "status">;
  readonly actions?: ReactNode;
  /** The polite "Up to date" / "Updating every few seconds" line, shown in the id row. */
  readonly live?: ReactNode;
}

/**
 * Breadcrumb, id (copyable), type and status badge, with the lifecycle actions beside them. The
 * status badge is the only status text inside this `<header>` (I-10).
 */
export function ScheduleHeader({ schedule, actions, live }: ScheduleHeaderProps) {
  const title = `${taskTypeLabel(schedule.type)} schedule`;
  return (
    <header className="flex flex-col gap-3">
      <Breadcrumb items={[{ to: "/schedules", label: "All schedules" }, { label: title }]} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted">
            <TaskTypeIcon type={schedule.type} className="size-5" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl leading-8 font-semibold">{title}</h1>
              <StatusBadge kind="schedule" status={schedule.status} />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="flex min-w-0 items-center gap-1">
                <span className="font-mono break-all">{schedule.id}</span>
                <CopyButton value={schedule.id} label="schedule id" />
              </span>
              {live}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <Link to="/schedules/new" className={buttonVariants({ variant: "outline" })}>
            New schedule
          </Link>
        </div>
      </div>
    </header>
  );
}
