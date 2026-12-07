import type { AttemptView } from "@sta/contracts";
import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { formatInstant, formatLag } from "@/shared/lib/time";
import { CopyButton } from "@/shared/ui/copy-button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";

const column = createColumnHelper<AttemptView>();
const dash = <span className="text-muted-foreground">—</span>;

const columns = [
  column.accessor("attemptNo", { header: "#" }),
  column.accessor("dueAt", { header: "Due", cell: ({ getValue }) => formatInstant(getValue()) }),
  column.accessor("startedAt", { header: "Started", cell: ({ getValue }) => formatInstant(getValue()) }),
  column.accessor("finishedAt", {
    header: "Finished",
    cell: ({ getValue }) => {
      const finished = getValue();
      return finished === null ? dash : formatInstant(finished);
    },
  }),
  column.accessor("lagMs", { header: "Lag", cell: ({ getValue }) => formatLag(getValue()) }),
  column.accessor("outcome", {
    header: "Outcome",
    cell: ({ getValue }) => <StatusBadge kind="attempt" status={getValue()} />,
  }),
  column.accessor("errorCode", {
    header: "Error code",
    cell: ({ getValue }) => getValue() ?? dash,
  }),
  column.accessor("correlationId", {
    header: "Correlation id",
    cell: ({ getValue }) => (
      <span className="flex items-center gap-1">
        <span className="font-mono text-xs break-all">{getValue()}</span>
        <CopyButton value={getValue()} label="correlation id" />
      </span>
    ),
  }),
];

/** Each attempt of a run, in order (FR-022). */
export function AttemptsTable({ attempts }: { attempts: readonly AttemptView[] }) {
  // eslint-disable-next-line react-hooks/incompatible-library -- documented TanStack Table usage
  const table = useReactTable({
    data: attempts as AttemptView[],
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => String(row.attemptNo),
  });
  return (
    <Table aria-label="Attempts" className="text-xs">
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
          <TableRow key={row.id}>
            {row.getVisibleCells().map((cell) => (
              <TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
