import type { RunStatus, ScheduleStatus, TaskType } from "@sta/domain";
import type { RunView, ScheduleDetail, ScheduleSummary } from "../read-models/schedule-views.js";

export const SCHEDULE_SORTS = ["createdAt", "-createdAt", "nextRunAt", "-nextRunAt"] as const;
/** A leading `-` means descending. Schedules without a next run sort last in both directions. */
export type ScheduleSort = (typeof SCHEDULE_SORTS)[number];

/** Combinable filters, ANDed (FR-024). */
export interface ScheduleFilter {
  readonly status?: ScheduleStatus | undefined;
  readonly type?: TaskType | undefined;
  readonly source?: string | undefined;
  readonly lastRunStatus?: RunStatus | undefined;
}

export interface PageRequest {
  /** 1-based. */
  readonly page: number;
  readonly pageSize: number;
}

export interface PageResult<T> {
  readonly items: readonly T[];
  /** Matching items in total, also when the page is past the end. */
  readonly total: number;
}

/** Read side of schedules (research R7). Reflects every committed write (FR-029). */
export interface ScheduleQueries {
  list(filter: ScheduleFilter, sort: ScheduleSort, page: PageRequest): Promise<PageResult<ScheduleSummary>>;
  /** `null` for an unknown id. Includes the payload and the 5 latest runs. */
  detail(id: string): Promise<ScheduleDetail | null>;
  /** `null` for an unknown schedule. Most recent planned time first, each run with its attempts. */
  runs(scheduleId: string, page: PageRequest): Promise<PageResult<RunView> | null>;
}

export const SCHEDULE_QUERIES = Symbol("SCHEDULE_QUERIES");
