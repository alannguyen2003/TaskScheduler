// 006 T036 — the redesigned list (contracts/web-ui-delta.md §4.1).
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RouteObject } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatInstant } from "@/shared/lib/time";
import { page, summary, uuid } from "@/test/fixtures";
import { jsonResponse, renderRoutes } from "@/test/render";
import { SchedulesListPage } from "./pages/SchedulesListPage";

const routes: RouteObject[] = [
  { path: "/schedules", element: <SchedulesListPage /> },
  { path: "/schedules/new", element: <p>create form</p> },
  { path: "/schedules/:id", element: <p>detail screen</p> },
];

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

function serve(body: unknown) {
  fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(200, body)));
}

const search = (router: { state: { location: { search: string } } }) =>
  Object.fromEntries(new URLSearchParams(router.state.location.search));

describe("SchedulesListPage — status buttons", () => {
  it("filters by status with pressed buttons, All first", async () => {
    serve(page([summary()]));
    const { router } = renderRoutes(routes, "/schedules");
    await screen.findByRole("table");
    const group = screen.getByRole("group", { name: "Filter by status" });
    const buttons = within(group).getAllByRole("button");

    expect(buttons.map((button) => button.textContent)).toEqual([
      "All",
      "Active",
      "Paused",
      "Cancelled",
      "Completed",
    ]);
    expect(within(group).getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(within(group).getByRole("button", { name: "Paused" }));
    expect(search(router)).toEqual({ status: "paused" });
    expect(within(group).getByRole("button", { name: "Paused" })).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(within(group).getByRole("button", { name: "All" }));
    expect(search(router)).toEqual({});
  });
});

describe("SchedulesListPage — More filters", () => {
  it("stays closed for address values, shows them as chips and counts them", async () => {
    serve(page([summary()]));
    renderRoutes(routes, "/schedules?type=EMAIL&pageSize=50");
    await screen.findByRole("table");
    const trigger = screen.getByRole("button", { name: /^More filters/ });

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveAccessibleName(expect.stringContaining("2 active"));
    expect(screen.getByText("Type: Email")).toBeInTheDocument();
    expect(screen.getByText("Page size: 50")).toBeInTheDocument();

    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(
      within(screen.getByRole("group", { name: "Filter by status" })).getByRole("button", { name: "Paused" }),
    );
    expect(screen.getByRole("button", { name: /^More filters/ })).toHaveAttribute("aria-expanded", "false");
  });
});

describe("SchedulesListPage — chips", () => {
  it("removes one filter and goes back to page 1", async () => {
    serve(page([summary()], { total: 45 }));
    const { router } = renderRoutes(routes, "/schedules?status=active&type=EMAIL&page=2");
    await screen.findByRole("table");

    await userEvent.click(screen.getByRole("button", { name: "Remove Type: Email" }));

    expect(search(router)).toEqual({ status: "active" });
  });

  it("offers no Clear filters button without filters", async () => {
    serve(page([summary()]));
    renderRoutes(routes, "/schedules");
    await screen.findByRole("table");

    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });
});

describe("SchedulesListPage — times", () => {
  it("shows relative times with the exact time on focus", async () => {
    const now = Date.parse("2027-03-04T10:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    const createdAt = new Date(now - 5 * 60_000).toISOString();
    serve(page([summary({ id: uuid(3), createdAt })]));
    renderRoutes(routes, "/schedules");

    const time = await screen.findByText("5 min ago");
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("dateTime", createdAt);

    act(() => time.focus());
    expect(await screen.findByRole("tooltip")).toHaveTextContent(formatInstant(createdAt));
  });
});

describe("SchedulesListPage — empty system", () => {
  it("guides the first schedule in three steps", async () => {
    serve(page([]));
    renderRoutes(routes, "/schedules");

    await screen.findByText("No schedules yet");
    expect(screen.getByText("Choose a task type")).toBeInTheDocument();
    expect(screen.getByText("Set the timing")).toBeInTheDocument();
    expect(screen.getByText("Follow the runs")).toBeInTheDocument();
  });
});
