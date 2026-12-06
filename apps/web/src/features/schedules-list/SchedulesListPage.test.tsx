// 005 T019 — the schedules list (US1; FR-005, FR-010–FR-016, SC-005).
import type { RunStatus, ScheduleSummaryPage } from "@sta/contracts";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RouteObject } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, summary, uuid } from "@/test/fixtures";
import {
  advanceTimers as advance,
  envelope,
  flushTimers as flush,
  jsonResponse,
  renderRoutes,
  setVisibility,
} from "@/test/render";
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
  setVisibility("visible");
});

const listCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/schedules"));
const lastQuery = () => new URL(String(listCalls().at(-1)?.[0]), "http://x").searchParams;

/** Answers every list request with whatever `current` holds when it arrives. */
function serve(initial: ScheduleSummaryPage | (() => Response)) {
  const state = { current: initial };
  fetchMock.mockImplementation(() => {
    const value = state.current;
    return Promise.resolve(typeof value === "function" ? value() : jsonResponse(200, value));
  });
  return state;
}

describe("SchedulesListPage — rows", () => {
  it("shows the FR-011 columns, and the first cell links to the detail screen", async () => {
    serve(
      page(
        [
          summary({
            id: uuid(7),
            type: "EMAIL",
            status: "paused",
            source: "erp",
            timing: { kind: "cron", cronExpr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh" },
            lastRun: {
              id: uuid(70),
              status: "failed",
              scheduledAt: "2026-12-05T01:00:00.000Z",
              finishedAt: null,
            },
            nextRunAt: null,
          }),
          summary({ id: uuid(8), type: "FILE_READ", lastRun: null, nextRunAt: "2027-01-01T00:00:00.000Z" }),
        ],
        { total: 2 },
      ),
    );
    const { router } = renderRoutes(routes, "/schedules");

    await screen.findByText("No run yet");
    const table = screen.getByRole("table");
    for (const header of ["Type", "Status", "Timing", "Source", "Last run", "Next run", "Created"]) {
      expect(within(table).getByRole("columnheader", { name: header })).toBeInTheDocument();
    }
    const [, first, second] = within(table).getAllByRole("row");
    expect(within(first!).getByText("Paused")).toBeInTheDocument();
    expect(within(first!).getByText("0 8 * * 1-5")).toBeInTheDocument();
    expect(within(first!).getByText("Asia/Ho_Chi_Minh")).toBeInTheDocument();
    expect(within(first!).getByText("erp")).toBeInTheDocument();
    expect(within(first!).getByText("Failed")).toBeInTheDocument();
    expect(within(second!).getByText("No run yet")).toBeInTheDocument();
    expect(within(first!).getAllByText("—").length).toBeGreaterThan(0);

    const link = within(first!).getByRole("link", { name: /Email/ });
    expect(link).toHaveAttribute("href", `/schedules/${uuid(7)}`);
    await userEvent.click(link);
    expect(router.state.location.pathname).toBe(`/schedules/${uuid(7)}`);
  });

  it("shows the total and pages through with Previous and Next", async () => {
    serve(page([summary()], { total: 45 }));
    const { router } = renderRoutes(routes, "/schedules");

    expect(await screen.findByText("Page 1 of 3")).toBeInTheDocument();
    expect(screen.getByText("45 schedules")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(router.state.location.search).toBe("?page=2");
    expect(lastQuery().get("page")).toBe("2");
  });
});

describe("SchedulesListPage — filters and address", () => {
  it("writes Status and Type to the address and resets to page 1", async () => {
    serve(page([summary()], { total: 45 }));
    const { router } = renderRoutes(routes, "/schedules?page=3");
    await screen.findByRole("table");

    await userEvent.selectOptions(screen.getByLabelText("Status"), "paused");
    expect(new URLSearchParams(router.state.location.search).get("status")).toBe("paused");
    expect(new URLSearchParams(router.state.location.search).get("page")).toBeNull();

    await userEvent.selectOptions(screen.getByLabelText("Type"), "EMAIL");
    expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({
      status: "paused",
      type: "EMAIL",
    });
    expect(Object.fromEntries(lastQuery())).toEqual({ status: "paused", type: "EMAIL" });
  });

  it("debounces the source input and writes only a valid name", async () => {
    vi.useFakeTimers();
    serve(page([summary()]));
    const { router } = renderRoutes(routes, "/schedules");
    await flush();
    const source = screen.getByLabelText("Source");

    // user-event's own timers do not mix with fake timers here, so typing is simulated directly.
    fireEvent.change(source, { target: { value: "e" } });
    await act(() => vi.advanceTimersByTimeAsync(200));
    fireEvent.change(source, { target: { value: "erp" } });
    await act(() => vi.advanceTimersByTimeAsync(399));
    expect(router.state.location.search).toBe("");

    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(router.state.location.search).toBe("?source=erp");

    fireEvent.change(source, { target: { value: "erp x" } });
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(router.state.location.search).toBe("?source=erp");
    expect(screen.getByText(/must be 1–64 characters/)).toBeInTheDocument();
  });

  it("falls back to the default view for invalid values and replaces the address (FR-013)", async () => {
    serve(page([summary()]));
    const { router } = renderRoutes(routes, "/schedules?status=bogus&page=0&type=EMAIL");
    await screen.findByRole("table");

    expect(router.state.location.search).toBe("?type=EMAIL");
    expect(router.state.historyAction).toBe("REPLACE");
    expect(Object.fromEntries(lastQuery())).toEqual({ type: "EMAIL" });
  });

  it("goes to the last page when the page is past the end", async () => {
    const state = serve(page([], { page: 9, total: 45 }));
    const { router } = renderRoutes(routes, "/schedules?page=9");

    await vi.waitFor(() => expect(router.state.location.search).toBe("?page=3"));
    state.current = page([summary()], { page: 3, total: 45 });
    expect(await screen.findByText("Page 3 of 3")).toBeInTheDocument();
  });

  it("clears every filter", async () => {
    serve(page([summary()]));
    const { router } = renderRoutes(routes, "/schedules?status=active&type=EMAIL&sort=nextRunAt");
    await screen.findByRole("table");

    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(router.state.location.search).toBe("");
  });
});

describe("SchedulesListPage — empty and error states", () => {
  it("offers to clear filters when filters hide everything (FR-014)", async () => {
    serve(page([]));
    const { router } = renderRoutes(routes, "/schedules?status=paused");

    const empty = await screen.findByText("No schedules match these filters");
    await userEvent.click(within(empty.parentElement!).getByRole("button", { name: "Clear filters" }));

    expect(router.state.location.search).toBe("");
  });

  it("offers to create a schedule when the system is empty", async () => {
    serve(page([]));
    renderRoutes(routes, "/schedules");

    const empty = await screen.findByText("No schedules yet");
    expect(within(empty.parentElement!).getByRole("link", { name: "Create a schedule" })).toHaveAttribute(
      "href",
      "/schedules/new",
    );
  });

  it("shows the code and correlation id, and Retry refetches", async () => {
    const state = serve(() => envelope(500, "INTERNAL_ERROR", "boom", undefined, "corr-500"));
    renderRoutes(routes, "/schedules");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("INTERNAL_ERROR");
    expect(alert).toHaveTextContent("corr-500");
    expect(alert).not.toHaveTextContent("boom");

    state.current = page([summary()]);
    await userEvent.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the Refresh button refetches", async () => {
    serve(page([summary()]));
    renderRoutes(routes, "/schedules");
    await screen.findByRole("table");
    const before = listCalls().length;

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await vi.waitFor(() => expect(listCalls().length).toBe(before + 1));
  });
});

describe("SchedulesListPage — refresh policy", () => {
  const NOW = Date.parse("2026-12-06T10:00:00.000Z");
  const inMs = (ms: number) => new Date(NOW + ms).toISOString();
  const lastRun = (status: RunStatus) => ({
    id: uuid(90),
    status,
    scheduledAt: inMs(5000),
    finishedAt: null,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it("makes no request for 60 s while every row is idle (SC-005)", async () => {
    serve(
      page([
        summary({ id: uuid(1), nextRunAt: null, lastRun: lastRun("success") }),
        summary({ id: uuid(2), nextRunAt: inMs(120_000) }),
      ]),
    );
    renderRoutes(routes, "/schedules");
    await flush();
    expect(listCalls()).toHaveLength(1);

    await advance(60_000);

    expect(listCalls()).toHaveLength(1);
    expect(screen.getByText("Up to date")).toBeInTheDocument();
  });

  it("wakes once at the due time, polls every 3 s while running, then stops", async () => {
    const state = serve(page([summary({ nextRunAt: inMs(5000) })]));
    renderRoutes(routes, "/schedules");
    await flush();
    expect(listCalls()).toHaveLength(1);

    state.current = page([summary({ nextRunAt: null, lastRun: lastRun("running") })]);
    await advance(5900);
    expect(listCalls()).toHaveLength(1);
    await advance(200);
    expect(listCalls()).toHaveLength(2);
    expect(screen.getByText("Updating every few seconds")).toBeInTheDocument();

    await advance(3000);
    expect(listCalls()).toHaveLength(3);

    state.current = page([summary({ nextRunAt: null, lastRun: lastRun("success") })]);
    await advance(3000);
    expect(listCalls()).toHaveLength(4);
    expect(within(screen.getByRole("table")).getByText("Success")).toBeInTheDocument();

    await advance(30_000);
    expect(listCalls()).toHaveLength(4);
    expect(screen.getByText("Up to date")).toBeInTheDocument();
  });

  it("stops polling while the tab is hidden and resumes when visible", async () => {
    serve(page([summary({ nextRunAt: null, lastRun: lastRun("running") })]));
    renderRoutes(routes, "/schedules");
    await flush();
    await advance(3000);
    expect(listCalls()).toHaveLength(2);

    act(() => setVisibility("hidden"));
    await advance(15_000);
    expect(listCalls()).toHaveLength(2);

    act(() => setVisibility("visible"));
    await advance(3000);
    expect(listCalls().length).toBeGreaterThan(2);
  });

  it("keeps the rows but marks them out of date when a refresh fails, and Retry recovers (FR-005)", async () => {
    const state = serve(page([summary({ nextRunAt: null, lastRun: lastRun("running") })]));
    renderRoutes(routes, "/schedules");
    await flush();
    expect(screen.getByRole("table")).toBeInTheDocument();

    state.current = () => {
      throw new TypeError("Failed to fetch");
    };
    fetchMock.mockImplementation(() => Promise.reject(new TypeError("Failed to fetch")));
    await advance(3000);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Cannot reach the system");
    expect(alert).toHaveTextContent("NETWORK_ERROR");
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText(/Last updated/)).toBeInTheDocument();
    expect(screen.getByRole("table").closest("[data-stale]")).toHaveAttribute("data-stale", "true");

    serve(page([summary({ nextRunAt: null, lastRun: lastRun("success") })]));
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await advance(0);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Last updated/)).toBeNull();
  });
});
