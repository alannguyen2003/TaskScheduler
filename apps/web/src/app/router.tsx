import { createBrowserRouter, Navigate, type RouteObject } from "react-router";
import { CreateSchedulePage } from "@/features/create-schedule/pages/CreateSchedulePage";
import { PushSimulatorPage } from "@/features/push-simulator/pages/PushSimulatorPage";
import { ScheduleDetailPage } from "@/features/schedule-detail/pages/ScheduleDetailPage";
import { SchedulesListPage } from "@/features/schedules-list/pages/SchedulesListPage";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Layout } from "./layout";

function NotFound() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Page not found</CardTitle>
      </CardHeader>
      <CardContent>There is nothing at this address.</CardContent>
    </Card>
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
