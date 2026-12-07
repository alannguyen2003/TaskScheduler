import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { Link } from "react-router";
import { Badge } from "@/shared/ui/badge";
import { CopyButton } from "@/shared/ui/copy-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import type { PushAnswer, PushOutcome } from "../lib/simulation";

const OUTCOME: Record<PushOutcome, { text: string; tone: "success" | "info" | "warning" | "destructive" }> = {
  created: { text: "Created", tone: "success" },
  replayed: { text: "Replayed", tone: "info" },
  conflict: { text: "Conflict", tone: "warning" },
  error: { text: "Error", tone: "destructive" },
};

const column = createColumnHelper<PushAnswer>();
const dash = <span className="text-muted-foreground">—</span>;

const columns = [
  column.accessor("index", { header: "#" }),
  column.accessor("outcome", {
    header: "Outcome",
    cell: ({ getValue }) => <Badge variant={OUTCOME[getValue()].tone}>{OUTCOME[getValue()].text}</Badge>,
  }),
  column.accessor("httpStatus", {
    header: "HTTP status",
    cell: ({ getValue }) => (getValue() === 0 ? "No answer" : getValue()),
  }),
  column.accessor("scheduleId", {
    header: "Schedule",
    cell: ({ getValue }) => {
      const id = getValue();
      return id === undefined ? (
        dash
      ) : (
        <Link
          to={`/schedules/${id}`}
          title={id}
          className="block max-w-40 truncate rounded-sm font-mono text-xs underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {id}
        </Link>
      );
    },
  }),
  column.accessor("correlationId", {
    header: "Correlation id",
    cell: ({ getValue }) =>
      getValue() === "" ? (
        dash
      ) : (
        <span className="flex items-center gap-1">
          <span className="max-w-40 truncate font-mono text-xs" title={getValue()}>
            {getValue()}
          </span>
          <CopyButton value={getValue()} label="correlation id" />
        </span>
      ),
  }),
  column.accessor("errorCode", { header: "Error code", cell: ({ getValue }) => getValue() ?? dash }),
];

/** Every answer of the last batch, in sending order (FR-053). */
export function ResultsTable({ answers }: { answers: readonly PushAnswer[] }) {
  // eslint-disable-next-line react-hooks/incompatible-library -- documented TanStack Table usage
  const table = useReactTable({
    data: answers as PushAnswer[],
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => String(row.index),
  });
  return (
    <Table aria-label="Push results">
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
