import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ScheduleSummary } from "@sta/contracts";
import { scheduleKeys } from "@/services/query-keys";
import { listSchedules } from "@/services/schedules.service";
import { nextRefetchDelay, rowInProgress } from "@/shared/lib/work-in-progress";
import type { ListParams } from "../lib/list-params";

function listRefetchDelay(items: readonly ScheduleSummary[], now: number): number | false {
  return nextRefetchDelay(
    items.map((item) => item.nextRunAt),
    items.some((item) => rowInProgress(item, now)),
    now,
  );
}

/**
 * One page of schedules (contracts/web-ui.md §4). It refreshes every 3 s only while a row has work
 * in progress, wakes once when a shown next run time is reached, and never while the tab is
 * hidden (FR-016, SC-005).
 */
export function useSchedulesList(params: ListParams) {
  const query = useQuery({
    queryKey: scheduleKeys.list(params),
    queryFn: () => listSchedules(params),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => listRefetchDelay(q.state.data?.items ?? [], Date.now()),
    refetchIntervalInBackground: false,
  });
  // Judged at the time of the last answer, so rendering stays pure.
  const isPolling = (query.data?.items ?? []).some((item) => rowInProgress(item, query.dataUpdatedAt));
  return { ...query, isPolling };
}
