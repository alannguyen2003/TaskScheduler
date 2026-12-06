import type { ListSchedulesQuery } from "@sta/contracts";

/** TanStack Query key factory (Constitution IX; 005 contracts/web-ui.md §3). */
export const systemKeys = {
  all: ["system"] as const,
  readiness: () => [...systemKeys.all, "readiness"] as const,
};

/** The list parameters as the screen holds them (data-model §4). */
export type ScheduleListParams = ListSchedulesQuery;

export const scheduleKeys = {
  all: ["schedules"] as const,
  lists: () => [...scheduleKeys.all, "list"] as const,
  list: (params: ScheduleListParams) => [...scheduleKeys.lists(), params] as const,
  details: () => [...scheduleKeys.all, "detail"] as const,
  detail: (id: string) => [...scheduleKeys.details(), id] as const,
  runs: (id: string, page: number) => [...scheduleKeys.detail(id), "runs", page] as const,
};

export const cronKeys = {
  all: ["cron"] as const,
  preview: (expr: string, timezone: string, count: number) =>
    [...cronKeys.all, "preview", expr, timezone, count] as const,
};
