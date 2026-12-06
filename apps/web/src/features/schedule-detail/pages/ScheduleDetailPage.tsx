import { Link, useParams, useSearchParams } from "react-router";
import { ApiError } from "@/services/api-error";
import { formatInstant } from "@/shared/lib/time";
import { cn } from "@/shared/lib/utils";
import { buttonVariants } from "@/shared/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { ErrorState } from "@/shared/ui/error-state";
import { Pagination } from "@/shared/ui/pagination";
import { Skeleton } from "@/shared/ui/skeleton";
import { DefinitionCard } from "../components/DefinitionCard";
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
          <CardHeader>
            <CardTitle>Schedule not found</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3">
            <p>There is no schedule with this id.</p>
            <Link to="/schedules" className={buttonVariants({ variant: "outline" })}>
              Back to schedules
            </Link>
          </CardContent>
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
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-40 w-full" />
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
          <p className="text-xs text-neutral-600">
            Last updated {formatInstant(new Date(schedule.dataUpdatedAt).toISOString())}
          </p>
        )}
        <ScheduleHeader
          schedule={data}
          actions={<LifecycleActions status={data.status} pending={actions.pending} onAction={actions.run} />}
        />
        <p aria-live="polite" className="text-xs text-neutral-500">
          {schedule.isPolling ? "Updating every few seconds" : "Up to date"}
        </p>
        <DefinitionCard schedule={data} />
        <Card>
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
      </div>
    </div>
  );
}
