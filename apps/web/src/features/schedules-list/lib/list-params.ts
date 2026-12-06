import {
  RunStatus,
  ScheduleSort,
  ScheduleStatus,
  SourceNameSchema,
  TaskType,
  type ListSchedulesQuery,
} from "@sta/contracts";
import { scheduleListQuery } from "@/services/schedules.service";

// The list view state kept in the address (data-model §4, research R5).

export type ListParams = ListSchedulesQuery;
export const PAGE_SIZES = [10, 20, 50, 100] as const;

export const DEFAULT_LIST_PARAMS: ListParams = Object.freeze({ sort: "-createdAt", page: 1, pageSize: 20 });

/** What a filter control may change. `undefined` removes a filter. */
export type ListChange = Partial<Pick<ListParams, "status" | "type" | "lastRunStatus" | "source">> &
  Partial<Pick<ListParams, "sort" | "pageSize">>;

const FILTER_KEYS = ["status", "type", "lastRunStatus", "source"] as const;

function positiveInt(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return n >= 1 && Number.isSafeInteger(n) ? n : undefined;
}

function compact(params: ListParams): ListParams {
  const result: ListParams = { sort: params.sort, page: params.page, pageSize: params.pageSize };
  for (const key of FILTER_KEYS) {
    const value = params[key];
    if (value !== undefined) Object.assign(result, { [key]: value });
  }
  return result;
}

/** Checks each parameter on its own; an invalid value is dropped and its default used. */
export function parseListParams(search: URLSearchParams): ListParams {
  const pick = <T>(
    schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } },
    key: string,
  ) => {
    const raw = search.get(key);
    if (raw === null) return undefined;
    const parsed = schema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  };
  const pageSize = positiveInt(search.get("pageSize"));
  return compact({
    status: pick(ScheduleStatus, "status"),
    type: pick(TaskType, "type"),
    lastRunStatus: pick(RunStatus, "lastRunStatus"),
    source: pick(SourceNameSchema, "source"),
    sort: pick(ScheduleSort, "sort") ?? DEFAULT_LIST_PARAMS.sort,
    page: positiveInt(search.get("page")) ?? DEFAULT_LIST_PARAMS.page,
    pageSize: (PAGE_SIZES as readonly number[]).includes(pageSize ?? 0)
      ? pageSize!
      : DEFAULT_LIST_PARAMS.pageSize,
  });
}

/** The address for `params`, leaving defaults out. */
export function toSearchParams(params: ListParams): URLSearchParams {
  return scheduleListQuery(params);
}

/** A filter, sort or page-size change always goes back to page 1. */
export function withFilter(params: ListParams, change: ListChange): ListParams {
  return compact({ ...params, ...change, page: 1 });
}

export function hasFilters(params: ListParams): boolean {
  return FILTER_KEYS.some((key) => params[key] !== undefined);
}
