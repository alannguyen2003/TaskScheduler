import { SearchX } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import { ApiError } from "@/services/api-error";
import { formatInstant } from "@/shared/lib/time";
import { cn } from "@/shared/lib/utils";
import { buttonVariants } from "@/shared/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { EmptyState } from "@/shared/ui/empty-state";
import { ErrorState } from "@/shared/ui/error-state";
import { Pagination } from "@/shared/ui/pagination";
import { Skeleton } from "@/shared/ui/skeleton";
import { DefinitionCard } from "../components/DefinitionCard";
import { KeyFigures } from "../components/KeyFigures";
import { LifecycleActions } from "../components/LifecycleActions";
import { RunsTable } from "../components/RunsTable";
import { ScheduleHeader } from "../components/ScheduleHeader";
import { useLifecycleActions } from "../hooks/use-lifecycle-action";
import { useRuns } from "../hooks/use-runs";
import { useSchedule } from "../hooks/use-schedule";

function positivePage(value: string | null): number {
  const n = value !== null && /^\d+$/.test(value) ? Number(value) : 1;
  return n >= 1 ? n : 1;
}

const isNotFound = (error: unknown) =>
  error instanceof ApiError && (error.code === "SCHEDULE_NOT_FOUND" || error.code === "VALIDATION_ERROR");

/** One schedule: definition, runs, attempts, results and lifecycle actions (US2). */
export function ScheduleDetailPage() {
  const { id = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const runsPage = positivePage(searchParams.get("runsPage"));
  const schedule = useSchedule(id, runsPage);
  const runs = useRuns(id, runsPage);
  const actions = useLifecycleActions(id);

  if (schedule.data === undefined) {
    if (schedule.isError && isNotFound(schedule.error)) {
      return (
        <Card>
          <EmptyState
            icon={SearchX}
            title="Schedule not found"
            titleAs="h1"
            description="There is no schedule with this id."
            action={
              <Link to="/schedules" className={buttonVariants({ variant: "outline" })}>
                Back to schedules
              </Link>
            }
          />
        </Card>
      );
    }
    if (schedule.isError) {
      return (
        <ErrorState
          error={schedule.error}
          onRetry={() => void schedule.refetch()}
          retrying={schedule.isFetching}
        />
      );
    }
    return (
      <div className="flex flex-col gap-6" aria-busy="true">
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-48" />
          <div className="flex items-center gap-3">
            <Skeleton className="size-10" />
            <Skeleton className="h-8 w-64" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  const data = schedule.data;
  const stale = (schedule.isError || runs.isError) && !isNotFound(schedule.error);
  const staleError = schedule.isError ? schedule.error : runs.error;

  return (
    <div className="flex flex-col gap-6">
      {stale && (
        <ErrorState
          error={staleError}
          onRetry={() => {
            void schedule.refetch();
            void runs.refetch();
          }}
          retrying={schedule.isFetching}
        />
      )}
      {actions.error !== null && <ErrorState error={actions.error} />}
      <div data-stale={stale ? "true" : "false"} className={cn("flex flex-col gap-6", stale && "opacity-60")}>
        {stale && (
          <p className="text-xs text-muted-foreground">
            Last updated {formatInstant(new Date(schedule.dataUpdatedAt).toISOString())}
          </p>
        )}
        <ScheduleHeader
          schedule={data}
          actions={<LifecycleActions status={data.status} pending={actions.pending} onAction={actions.run} />}
          live={
            <p aria-live="polite" className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={cn(
                  "size-1.5 rounded-full",
                  schedule.isPolling ? "bg-success-fg motion-safe:animate-pulse" : "bg-border-strong",
                )}
              />
              {schedule.isPolling ? "Updating every few seconds" : "Up to date"}
            </p>
          }
        />
        <KeyFigures schedule={data} runsTotal={runs.data?.total} />
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Runs</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {runs.data === undefined ? (
                runs.isError ? null : (
                  <Skeleton className="h-24 w-full" />
                )
              ) : (
                <>
                  <RunsTable runs={runs.data.items} type={data.type} />
                  {runs.data.total > 0 && (
                    <Pagination
                      page={runsPage}
                      pageSize={runs.data.pageSize}
                      total={runs.data.total}
                      noun={["run", "runs"]}
                      onPage={(page) => setSearchParams(page === 1 ? {} : { runsPage: String(page) })}
                    />
                  )}
                </>
              )}
            </CardContent>
          </Card>
          <div className="min-w-0 self-start xl:sticky xl:top-6">
            <DefinitionCard schedule={data} />
          </div>
        </div>
      </div>
    </div>
  );
}
