import type { RunView, TaskType } from "@sta/contracts";
import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { cancelReasonLabel } from "@/shared/lib/labels";
import { formatInstant } from "@/shared/lib/time";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { AttemptsTable } from "./AttemptsTable";
import { ResultViewer } from "./ResultViewer";

const column = createColumnHelper<RunView>();
const dash = <span className="text-muted-foreground">—</span>;

interface RunsTableMeta {
  readonly expanded: ReadonlySet<string>;
  readonly toggle: (id: string) => void;
}

// Module-level, so cells keep their identity across renders and an expand button is never
// remounted; the expanded set reaches the cells through the table's `meta`.
const columns = [
  column.display({
    id: "expand",
    header: () => <span className="sr-only">Attempts</span>,
    cell: ({ row, table }) => {
      const { expanded, toggle } = table.options.meta as RunsTableMeta;
      const open = expanded.has(row.original.id);
      return (
        <Button
          variant="ghost"
          size="icon"
          aria-expanded={open}
          aria-label={`Show attempts for run planned ${formatInstant(row.original.scheduledAt)}`}
          onClick={() => toggle(row.original.id)}
        >
          {open ? (
            <ChevronDownIcon className="size-4" aria-hidden />
          ) : (
            <ChevronRightIcon className="size-4" aria-hidden />
          )}
        </Button>
      );
    },
  }),
  column.accessor("scheduledAt", { header: "Planned", cell: ({ getValue }) => formatInstant(getValue()) }),
  column.accessor("status", {
    header: "Status",
    cell: ({ getValue }) => <StatusBadge kind="run" status={getValue()} />,
  }),
  column.accessor("attemptCount", { header: "Attempts" }),
  column.accessor("lastError", {
    header: "Last error",
    cell: ({ getValue }) => {
      const error = getValue();
      return error === null ? dash : <span className="break-all">{`${error.code}: ${error.message}`}</span>;
    },
  }),
  column.accessor("cancelReason", {
    header: "Cancel reason",
    cell: ({ getValue }) => {
      const reason = getValue();
      return reason === null ? dash : cancelReasonLabel(reason);
    },
  }),
];

export interface RunsTableProps {
  readonly runs: readonly RunView[];
  readonly type: TaskType;
}

/**
 * The runs page (FR-021). Expanded runs are kept by run id, so they stay open across refreshes
 * (FR-027).
 */
export function RunsTable({ runs, type }: RunsTableProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setExpanded((open) => {
      const next = new Set(open);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // eslint-disable-next-line react-hooks/incompatible-library -- documented TanStack Table usage
  const table = useReactTable({
    data: runs as RunView[],
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.id,
    meta: { expanded, toggle } satisfies RunsTableMeta,
  });
  if (runs.length === 0) return <p className="text-sm text-muted-foreground">No runs yet</p>;

  return (
    <Table aria-label="Runs">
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
        {table.getRowModel().rows.map((row) => (
          <Fragment key={row.id}>
            <TableRow>
              {row.getVisibleCells().map((cell) => (
                <TableCell key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
            {expanded.has(row.original.id) && (
              <TableRow className="bg-surface-muted hover:bg-surface-muted">
                <TableCell colSpan={columns.length} className="flex-col">
                  <div className="flex flex-col gap-4 py-2">
                    {row.original.attempts.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No attempts yet</p>
                    ) : (
                      <AttemptsTable attempts={row.original.attempts} />
                    )}
                    {row.original.status === "success" && row.original.result !== null && (
                      <ResultViewer type={type} result={row.original.result} />
                    )}
                  </div>
                </TableCell>
              </TableRow>
            )}
          </Fragment>
        ))}
      </TableBody>
    </Table>
  );
}
