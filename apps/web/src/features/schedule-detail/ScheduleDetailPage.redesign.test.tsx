// 006 T057 — the two-column detail (contracts/web-ui-delta.md §4.3).
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RouteObject } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routeFetch } from "@/test/fetch-routes";
import { detail, page, runSummary, runView, uuid } from "@/test/fixtures";
import { envelope, jsonResponse, renderRoutes } from "@/test/render";
import { ScheduleDetailPage } from "./pages/ScheduleDetailPage";

const ID = uuid(5);
const routes: RouteObject[] = [
  { path: "/schedules/:id", element: <ScheduleDetailPage /> },
  { path: "/schedules", element: <p>schedules list</p> },
  { path: "/schedules/new", element: <p>create form</p> },
];

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

function serve(answer: () => Response) {
  routeFetch(fetchMock, [
    { method: "GET", path: new RegExp(`^/api/schedules/${ID}$`), handle: answer },
    {
      method: "GET",
      path: new RegExp(`^/api/schedules/${ID}/runs$`),
      handle: () =>
        jsonResponse(200, page([runView({ status: "success", nextAttemptAt: null })], { total: 3 })),
    },
  ]);
}

const loaded = () =>
  serve(() =>
    jsonResponse(
      200,
      detail({
        id: ID,
        status: "active",
        maxAttempts: 5,
        timeoutMs: 20_000,
        latestRuns: [runSummary({ status: "success", nextAttemptAt: null })],
      }),
    ),
  );

describe("ScheduleDetailPage — redesign", () => {
  it("shows the key figures from the loaded data", async () => {
    loaded();
    renderRoutes(routes, `/schedules/${ID}`);

    const figures = await screen.findByRole("group", { name: "Key figures" });
    expect(await within(figures).findByText("3 runs")).toBeInTheDocument();
    expect(within(figures).getByText("5 attempts · 20 s timeout")).toBeInTheDocument();
    expect(within(figures).getByText("Success")).toBeInTheDocument();
  });

  it("puts the type icon, live text and lifecycle actions in the header", async () => {
    loaded();
    renderRoutes(routes, `/schedules/${ID}`);
    await screen.findByText(ID);
    const header = screen.getByRole("heading", { level: 1 }).closest("header") as HTMLElement;

    expect(header.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(within(header).getByText("Up to date")).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it.each([
    ["Pause", "Stop planning new runs until resumed"],
    ["Cancel", "End this schedule for good; pending runs are cancelled"],
  ])("explains %s in a tooltip on focus", async (name, text) => {
    loaded();
    const user = userEvent.setup();
    renderRoutes(routes, `/schedules/${ID}`);
    const button = await screen.findByRole("button", { name });

    for (let presses = 0; presses < 40 && document.activeElement !== button; presses += 1) await user.tab();

    expect(button).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent(text);
  });

  it("shows runs and definition together without a click", async () => {
    loaded();
    renderRoutes(routes, `/schedules/${ID}`);

    expect(await screen.findByRole("heading", { name: "Runs" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Definition" })).toBeInTheDocument();
  });

  it("guides back from an unknown id", async () => {
    serve(() => envelope(404, "SCHEDULE_NOT_FOUND", "Schedule not found"));
    renderRoutes(routes, `/schedules/${ID}`);

    const title = await screen.findByText("Schedule not found");
    expect(
      within(title.parentElement as HTMLElement).getByRole("link", { name: "Back to schedules" }),
    ).toHaveAttribute("href", "/schedules");
  });

  it("keeps exactly one definition named Next run", async () => {
    loaded();
    renderRoutes(routes, `/schedules/${ID}`);
    await screen.findByRole("group", { name: "Key figures" });

    expect(screen.getAllByRole("definition", { name: "Next run" })).toHaveLength(1);
  });
});
