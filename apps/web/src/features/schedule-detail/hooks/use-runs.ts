import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { scheduleKeys } from "@/services/query-keys";
import { listRuns } from "@/services/schedules.service";
import { detailRefetchDelay } from "./use-schedule";

/** The shown runs page, refreshed on the same rule as the detail (FR-027). */
export function useRuns(id: string, page: number) {
  const client = useQueryClient();
  return useQuery({
    queryKey: scheduleKeys.runs(id, page),
    queryFn: () => listRuns(id, page),
    placeholderData: keepPreviousData,
    refetchInterval: () => detailRefetchDelay(client, id, page, Date.now()),
    refetchIntervalInBackground: false,
  });
}
