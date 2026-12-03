import { useQuery } from "@tanstack/react-query";
import { getReadiness } from "@/services/health.service";
import { systemKeys } from "@/services/query-keys";

/**
 * API readiness, fetched on mount, on window refocus and on demand (`refetch`).
 * No polling and no effect-based fetching (Constitution IX; research R13).
 */
export function useReadiness() {
  return useQuery({
    queryKey: systemKeys.readiness(),
    queryFn: getReadiness,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
