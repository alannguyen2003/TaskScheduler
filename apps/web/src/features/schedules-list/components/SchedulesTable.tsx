import type { ScheduleSummary } from "@sta/contracts";
import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { useMemo } from "react";
import { Link } from "react-router";
import { useNow } from "@/shared/hooks/use-now";
import { taskTypeLabel } from "@/shared/lib/labels";
import { RelativeTime } from "@/shared/ui/relative-time";
import { Skeleton } from "@/shared/ui/skeleton";
import { StatusBadge } from "@/shared/ui/status-badge";
import { TaskTypeIcon } from "@/shared/ui/task-type-icon";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";

const column = createColumnHelper<ScheduleSummary>();

const placeholder = <span className="text-muted-foreground">—</span>;

/** The FR-011 columns; `now` comes from one clock per table, not one timer per cell. */
function buildColumns(now: Date) {
  return [
    column.accessor("type", {
      header: "Type",
      cell: ({ row }) => (
        <span className="flex items-start gap-2">
          <TaskTypeIcon type={row.original.type} className="mt-0.5 text-muted-foreground" />
          <Link
            to={`/schedules/${row.original.id}`}
            className="rounded-sm font-medium text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {taskTypeLabel(row.original.type)}{" "}
            <span className="block font-mono text-xs font-normal text-muted-foreground">
              {row.original.id.slice(0, 8)}
            </span>
          </Link>
        </span>
      ),
    }),
    column.accessor("status", {
      header: "Status",
      cell: ({ getValue }) => <StatusBadge kind="schedule" status={getValue()} />,
    }),
    column.accessor("timing", {
      header: "Timing",
      // The rule and its zone, without the description (Clarifications Q1).
      cell: ({ getValue }) => {
        const timing = getValue();
        return timing.kind === "once" ? (
          <RelativeTime iso={timing.scheduleAt} now={now} />
        ) : (
          <span className="flex flex-col">
            <code className="font-mono text-xs">{timing.cronExpr}</code>
            <span className="text-xs text-muted-foreground">{timing.timezone}</span>
          </span>
        );
      },
    }),
    column.accessor("source", {
      header: "Source",
      cell: ({ getValue }) => {
        const source = getValue();
        return source === null ? (
          placeholder
        ) : (
          <span className="block max-w-40 truncate" title={source}>
            {source}
          </span>
        );
      },
    }),
    column.accessor("lastRun", {
      header: "Last run",
      cell: ({ getValue }) => {
        const lastRun = getValue();
        if (lastRun === null) return <span className="text-muted-foreground">No run yet</span>;
        return (
          <span className="flex flex-col items-start gap-1">
            <StatusBadge kind="run" status={lastRun.status} />
            <RelativeTime
              iso={lastRun.finishedAt ?? lastRun.scheduledAt}
              now={now}
              className="text-xs text-muted-foreground"
            />
          </span>
        );
      },
    }),
    column.accessor("nextRunAt", {
      header: "Next run",
      cell: ({ getValue }) => {
        const next = getValue();
        return next === null ? placeholder : <RelativeTime iso={next} now={now} />;
      },
    }),
    column.accessor("createdAt", {
      header: "Created",
      cell: ({ getValue }) => (
        <RelativeTime iso={getValue()} now={now} className="text-xs text-muted-foreground" />
      ),
    }),
  ];
}

const COLUMN_COUNT = 7;

export interface SchedulesTableProps {
  readonly items: readonly ScheduleSummary[] | undefined;
  readonly loading: boolean;
  readonly skeletonRows?: number;
}

/** The FR-011 columns; the first cell opens the detail screen (FR-015, R17). */
export function SchedulesTable({ items, loading, skeletonRows = 5 }: SchedulesTableProps) {
  const now = useNow(30_000);
  const columns = useMemo(() => buildColumns(now), [now]);
  // TanStack Table returns new functions on every render; the React Compiler skips this component.
  // eslint-disable-next-line react-hooks/incompatible-library -- documented TanStack Table usage
  const table = useReactTable({
    data: (items ?? []) as ScheduleSummary[],
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.id,
  });

  return (
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => (
              <TableHead key={header.id}>
                {flexRender(header.column.columnDef.header, header.getContext())}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {loading
          ? Array.from({ length: skeletonRows }, (_, i) => (
              <TableRow key={`skeleton-${i}`} aria-hidden>
                {Array.from({ length: COLUMN_COUNT }, (_, j) => (
                  <TableCell key={j}>
                    <Skeleton className="h-5 w-full" />
                  </TableCell>
                ))}
              </TableRow>
            ))
          : table.getRowModel().rows.map((row) => (
              <TableRow key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
      </TableBody>
    </Table>
  );
}
