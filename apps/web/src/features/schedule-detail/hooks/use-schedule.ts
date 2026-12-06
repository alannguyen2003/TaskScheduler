import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { RunSummary, RunViewPage, ScheduleDetail } from "@sta/contracts";
import { scheduleKeys } from "@/services/query-keys";
import { getSchedule } from "@/services/schedules.service";
import { nextRefetchDelay, runDueAt, runInProgress } from "@/shared/lib/work-in-progress";

/** The runs on screen: the detail's latest runs and the shown runs page. */
function shownRuns(client: QueryClient, id: string, runsPage: number): RunSummary[] {
  const detail = client.getQueryData<ScheduleDetail>(scheduleKeys.detail(id));
  const runs = client.getQueryData<RunViewPage>(scheduleKeys.runs(id, runsPage));
  return [...(detail?.latestRuns ?? []), ...(runs?.items ?? [])];
}

/**
 * When the detail screen fetches again (contracts/web-ui.md §4, FR-027): every 3 s while a shown
 * run is in progress, one wake-up at the next due time, otherwise never.
 */
export function detailRefetchDelay(client: QueryClient, id: string, runsPage: number, now: number) {
  const runs = shownRuns(client, id, runsPage);
  return nextRefetchDelay(
    runs.map(runDueAt),
    runs.some((run) => runInProgress(run, now)),
    now,
  );
}

/** One schedule's detail. Retries are off for 4xx in the app's defaults (not found stays final). */
export function useSchedule(id: string, runsPage: number) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: scheduleKeys.detail(id),
    queryFn: () => getSchedule(id),
    refetchInterval: () => detailRefetchDelay(client, id, runsPage, Date.now()),
    refetchIntervalInBackground: false,
  });
  // Judged at the time of the last answer, so rendering stays pure.
  const isPolling = (query.data?.latestRuns ?? []).some((run) => runInProgress(run, query.dataUpdatedAt));
  return { ...query, isPolling };
}
