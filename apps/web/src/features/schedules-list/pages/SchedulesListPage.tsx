import { RefreshCwIcon } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { formatInstant } from "@/shared/lib/time";
import { cn } from "@/shared/lib/utils";
import { Button, buttonVariants } from "@/shared/ui/button";
import { ErrorState } from "@/shared/ui/error-state";
import { PageHeader } from "@/shared/ui/page-header";
import { FiltersBar } from "../components/FiltersBar";
import { lastPageOf, Pagination } from "@/shared/ui/pagination";
import { SchedulesTable } from "../components/SchedulesTable";
import { useSchedulesList } from "../hooks/use-schedules-list";
import {
  DEFAULT_LIST_PARAMS,
  hasFilters,
  parseListParams,
  toSearchParams,
  withFilter,
  type ListChange,
  type ListParams,
} from "../lib/list-params";

/** The schedules list (US1): filters, sort and page live in the address (FR-013). */
export function SchedulesListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo(() => parseListParams(searchParams), [searchParams]);
  const { data, error, isPending, isError, isFetching, dataUpdatedAt, refetch, isPolling } =
    useSchedulesList(params);

  const navigate = useCallback(
    (next: ListParams, replace = false) => setSearchParams(toSearchParams(next), { replace }),
    [setSearchParams],
  );

  // Invalid values in the address fall back to the defaults; the address is corrected in place.
  const canonical = toSearchParams(params).toString();
  useEffect(() => {
    if (canonical !== searchParams.toString()) navigate(params, true);
  }, [canonical, searchParams, params, navigate]);

  // A page past the end (after filtering elsewhere) shows the last page that exists.
  const lastPage = data ? lastPageOf(data.total, params.pageSize) : undefined;
  useEffect(() => {
    if (
      data &&
      data.items.length === 0 &&
      data.total > 0 &&
      lastPage !== undefined &&
      params.page > lastPage
    ) {
      navigate({ ...params, page: lastPage }, true);
    }
  }, [data, lastPage, params, navigate]);

  const onChange = useCallback(
    (change: ListChange) => navigate(withFilter(params, change)),
    [navigate, params],
  );
  const onClear = useCallback(() => navigate(DEFAULT_LIST_PARAMS), [navigate]);
  const stale = isError && data !== undefined;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Schedules"
        description="Every scheduled task, its timing and how its runs went."
        actions={
          <>
            <p aria-live="polite" className="text-xs text-muted-foreground">
              {data === undefined ? "" : isPolling ? "Updating every few seconds" : "Up to date"}
            </p>
            <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
              <RefreshCwIcon
                className={cn("size-3.5", isFetching && "motion-safe:animate-spin")}
                aria-hidden
              />
              Refresh
            </Button>
            <Link to="/schedules/new" className={buttonVariants({ size: "sm" })}>
              New schedule
            </Link>
          </>
        }
      />

      <FiltersBar params={params} onChange={onChange} onClear={onClear} />

      {isError && data === undefined ? (
        <ErrorState error={error} onRetry={() => void refetch()} retrying={isFetching} />
      ) : (
        <>
          {stale && <ErrorState error={error} onRetry={() => void refetch()} retrying={isFetching} />}
          {data !== undefined && data.total === 0 ? (
            hasFilters(params) ? (
              <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-neutral-300 p-10 text-sm">
                <p className="font-medium">No schedules match these filters</p>
                <Button variant="outline" onClick={onClear}>
                  Clear filters
                </Button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-neutral-300 p-10 text-sm">
                <p className="font-medium">No schedules yet</p>
                <Link to="/schedules/new" className={buttonVariants()}>
                  Create a schedule
                </Link>
              </div>
            )
          ) : (
            <div
              data-stale={stale ? "true" : "false"}
              className={cn(
                "flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4",
                stale && "opacity-60",
              )}
            >
              {stale && (
                <p className="text-xs text-neutral-600">
                  Last updated {formatInstant(new Date(dataUpdatedAt).toISOString())}
                </p>
              )}
              <SchedulesTable items={data?.items} loading={isPending} />
              {data !== undefined && (
                <Pagination
                  page={params.page}
                  pageSize={params.pageSize}
                  total={data.total}
                  onPage={(page) => navigate({ ...params, page })}
                />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
