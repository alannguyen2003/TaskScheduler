import { createBrowserRouter, Link, Navigate, type RouteObject } from "react-router";
import { CreateSchedulePage } from "@/features/create-schedule/pages/CreateSchedulePage";
import { PushSimulatorPage } from "@/features/push-simulator/pages/PushSimulatorPage";
import { ScheduleDetailPage } from "@/features/schedule-detail/pages/ScheduleDetailPage";
import { SchedulesListPage } from "@/features/schedules-list/pages/SchedulesListPage";
import { SearchX } from "lucide-react";
import { buttonVariants } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { EmptyState } from "@/shared/ui/empty-state";
import { PageHeader } from "@/shared/ui/page-header";
import { Layout } from "./layout";

function NotFound() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Page not found"
        description="The address you opened does not match any screen."
        actions={
          <Link to="/schedules/new" className={buttonVariants()}>
            New schedule
          </Link>
        }
      />
      <Card>
        <EmptyState
          icon={SearchX}
          title="There is nothing at this address."
          action={
            <Link to="/schedules" className={buttonVariants({ variant: "outline" })}>
              Back to schedules
            </Link>
          }
        />
      </Card>
    </div>
  );
}

/** The routes (005 contracts/web-ui.md §1). Exported so tests can mount them in a memory router. */
export const routes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { index: true, element: <Navigate to="/schedules" replace /> },
      { path: "schedules", element: <SchedulesListPage /> },
      // Before ":id", so "new" is never read as an id.
      { path: "schedules/new", element: <CreateSchedulePage /> },
      { path: "schedules/:id", element: <ScheduleDetailPage /> },
      { path: "push-simulator", element: <PushSimulatorPage /> },
      { path: "*", element: <NotFound /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
