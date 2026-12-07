import { runStatusLabel, scheduleStatusLabel, taskTypeLabel } from "@/shared/lib/labels";
import { DEFAULT_LIST_PARAMS, type ListChange, type ListParams } from "./list-params";

// Applied filters as removable chips (006 data-model §3.1). The select and the chips share the
// sort labels below.

export const SORTS = [
  { value: "-createdAt", label: "Newest created" },
  { value: "createdAt", label: "Oldest created" },
  { value: "nextRunAt", label: "Next run, soonest" },
  { value: "-nextRunAt", label: "Next run, latest" },
] as const satisfies readonly { value: ListParams["sort"]; label: string }[];

export type FilterChipKey = "status" | "type" | "lastRunStatus" | "source" | "sort" | "pageSize";

export interface FilterChip {
  readonly key: FilterChipKey;
  readonly label: string;
  readonly value: string;
  /** The change that removes this chip, through the list's usual `withFilter`. */
  readonly clear: ListChange;
}

const sortLabel = (sort: ListParams["sort"]) => SORTS.find((option) => option.value === sort)?.label ?? sort;

/** One chip per applied filter, plus sort and page size when they differ from the defaults. */
export function filterChips(params: ListParams): FilterChip[] {
  const chips: FilterChip[] = [];
  if (params.status !== undefined) {
    chips.push({
      key: "status",
      label: "Status",
      value: scheduleStatusLabel(params.status).text,
      clear: { status: undefined },
    });
  }
  if (params.type !== undefined) {
    chips.push({ key: "type", label: "Type", value: taskTypeLabel(params.type), clear: { type: undefined } });
  }
  if (params.lastRunStatus !== undefined) {
    chips.push({
      key: "lastRunStatus",
      label: "Last run",
      value: runStatusLabel(params.lastRunStatus).text,
      clear: { lastRunStatus: undefined },
    });
  }
  if (params.source !== undefined) {
    chips.push({ key: "source", label: "Source", value: params.source, clear: { source: undefined } });
  }
  if (params.sort !== DEFAULT_LIST_PARAMS.sort) {
    chips.push({
      key: "sort",
      label: "Sort",
      value: sortLabel(params.sort),
      clear: { sort: DEFAULT_LIST_PARAMS.sort },
    });
  }
  if (params.pageSize !== DEFAULT_LIST_PARAMS.pageSize) {
    chips.push({
      key: "pageSize",
      label: "Page size",
      value: String(params.pageSize),
      clear: { pageSize: DEFAULT_LIST_PARAMS.pageSize },
    });
  }
  return chips;
}

/**
 * How many values inside "More filters" differ from the defaults: type, last run, sort and page
 * size. Status is left out (the status buttons show it), and so is source (always visible).
 */
export function moreFiltersCount(params: ListParams): number {
  return [
    params.type !== undefined,
    params.lastRunStatus !== undefined,
    params.sort !== DEFAULT_LIST_PARAMS.sort,
    params.pageSize !== DEFAULT_LIST_PARAMS.pageSize,
  ].filter(Boolean).length;
}
