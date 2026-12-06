import { RunStatus, ScheduleStatus, SourceNameSchema, TaskType } from "@sta/contracts";
import { useEffect, useId, useRef, useState } from "react";
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value";
import { runStatusLabel, scheduleStatusLabel, taskTypeLabel } from "@/shared/lib/labels";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Select } from "@/shared/ui/select";
import { PAGE_SIZES, type ListChange, type ListParams } from "../lib/list-params";

const SORTS = [
  { value: "-createdAt", label: "Newest created" },
  { value: "createdAt", label: "Oldest created" },
  { value: "nextRunAt", label: "Next run, soonest" },
  { value: "-nextRunAt", label: "Next run, latest" },
] as const;

const SOURCE_DEBOUNCE_MS = 400;

export interface FiltersBarProps {
  readonly params: ListParams;
  readonly onChange: (change: ListChange) => void;
  readonly onClear: () => void;
}

function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {children}
      </Select>
    </div>
  );
}

/** Status, type, last run, source, sort and page size (FR-012). Every control is labelled. */
export function FiltersBar({ params, onChange, onClear }: FiltersBarProps) {
  const sourceId = useId();
  const [sourceText, setSourceText] = useState(params.source ?? "");
  // Follow the address when it changes from elsewhere (Clear filters, back navigation).
  const [syncedSource, setSyncedSource] = useState(params.source);
  if (params.source !== syncedSource) {
    setSyncedSource(params.source);
    setSourceText(params.source ?? "");
  }

  const debouncedSource = useDebouncedValue(sourceText, SOURCE_DEBOUNCE_MS);
  const sourceCheck = debouncedSource === "" ? null : SourceNameSchema.safeParse(debouncedSource);
  const sourceError = sourceCheck && !sourceCheck.success ? sourceCheck.error.issues[0]?.message : undefined;

  // Write the source to the address only when the debounced text changed and is valid.
  const handled = useRef(debouncedSource);
  useEffect(() => {
    if (handled.current === debouncedSource) return;
    handled.current = debouncedSource;
    const next = debouncedSource === "" ? undefined : debouncedSource;
    if (next === params.source) return;
    if (next !== undefined && !SourceNameSchema.safeParse(next).success) return;
    onChange({ source: next });
  }, [debouncedSource, params.source, onChange]);

  const optional = <T extends string>(value: string): T | undefined =>
    value === "" ? undefined : (value as T);

  return (
    <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-4 lg:grid-cols-7">
      <FilterSelect
        label="Status"
        value={params.status ?? ""}
        onChange={(value) => onChange({ status: optional(value) })}
      >
        <option value="">Any</option>
        {ScheduleStatus.options.map((status) => (
          <option key={status} value={status}>
            {scheduleStatusLabel(status).text}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect
        label="Type"
        value={params.type ?? ""}
        onChange={(value) => onChange({ type: optional(value) })}
      >
        <option value="">Any</option>
        {TaskType.options.map((type) => (
          <option key={type} value={type}>
            {taskTypeLabel(type)}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect
        label="Last run"
        value={params.lastRunStatus ?? ""}
        onChange={(value) => onChange({ lastRunStatus: optional(value) })}
      >
        <option value="">Any</option>
        {RunStatus.options.map((status) => (
          <option key={status} value={status}>
            {runStatusLabel(status).text}
          </option>
        ))}
      </FilterSelect>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={sourceId}>Source</Label>
        <Input
          id={sourceId}
          value={sourceText}
          placeholder="Any"
          aria-invalid={sourceError !== undefined}
          aria-describedby={sourceError !== undefined ? `${sourceId}-error` : undefined}
          onChange={(event) => setSourceText(event.target.value)}
        />
        {sourceError !== undefined && (
          <p id={`${sourceId}-error`} className="text-xs text-red-700">
            {sourceError}
          </p>
        )}
      </div>
      <FilterSelect
        label="Sort"
        value={params.sort}
        onChange={(value) => onChange({ sort: value as ListParams["sort"] })}
      >
        {SORTS.map((sort) => (
          <option key={sort.value} value={sort.value}>
            {sort.label}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect
        label="Page size"
        value={String(params.pageSize)}
        onChange={(value) => onChange({ pageSize: Number(value) })}
      >
        {PAGE_SIZES.map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </FilterSelect>
      <Button variant="outline" onClick={onClear}>
        Clear filters
      </Button>
    </div>
  );
}
