import type { ScheduleSummary } from "@sta/contracts";
import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { Link } from "react-router";
import { taskTypeLabel } from "@/shared/lib/labels";
import { formatInstant } from "@/shared/lib/time";
import { Skeleton } from "@/shared/ui/skeleton";
import { StatusBadge } from "@/shared/ui/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";

const column = createColumnHelper<ScheduleSummary>();

const columns = [
  column.accessor("type", {
    header: "Type",
    cell: ({ row }) => (
      <Link
        to={`/schedules/${row.original.id}`}
        className="font-medium text-neutral-900 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400"
      >
        {taskTypeLabel(row.original.type)}{" "}
        <span className="block font-mono text-xs font-normal text-neutral-500">
          {row.original.id.slice(0, 8)}
        </span>
      </Link>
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
        <span>{formatInstant(timing.scheduleAt)}</span>
      ) : (
        <span className="flex flex-col">
          <code className="font-mono text-xs">{timing.cronExpr}</code>
          <span className="text-xs text-neutral-500">{timing.timezone}</span>
        </span>
      );
    },
  }),
  column.accessor("source", {
    header: "Source",
    cell: ({ getValue }) => getValue() ?? <span className="text-neutral-400">—</span>,
  }),
  column.accessor("lastRun", {
    header: "Last run",
    cell: ({ getValue }) => {
      const lastRun = getValue();
      if (lastRun === null) return <span className="text-neutral-500">No run yet</span>;
      return (
        <span className="flex flex-col items-start gap-1">
          <StatusBadge kind="run" status={lastRun.status} />
          <span className="text-xs text-neutral-500">
            {formatInstant(lastRun.finishedAt ?? lastRun.scheduledAt)}
          </span>
        </span>
      );
    },
  }),
  column.accessor("nextRunAt", {
    header: "Next run",
    cell: ({ getValue }) => {
      const next = getValue();
      return next === null ? <span className="text-neutral-400">—</span> : formatInstant(next);
    },
  }),
  column.accessor("createdAt", {
    header: "Created",
    cell: ({ getValue }) => <span className="text-xs text-neutral-600">{formatInstant(getValue())}</span>,
  }),
];

export interface SchedulesTableProps {
  readonly items: readonly ScheduleSummary[] | undefined;
  readonly loading: boolean;
  readonly skeletonRows?: number;
}

/** The FR-011 columns; the first cell opens the detail screen (FR-015, R17). */
export function SchedulesTable({ items, loading, skeletonRows = 5 }: SchedulesTableProps) {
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
                {columns.map((_, j) => (
                  <TableCell key={j}>
                    <Skeleton className="h-4 w-full" />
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
