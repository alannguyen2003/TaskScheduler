// 005 T016 — FR-001: navigation on every screen, the active link marked, "/" opens the list.
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderRoutes } from "@/test/render";
import { routes } from "./router";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  // The readiness indicator and any screen query; an empty list answers everything harmlessly.
  fetchMock.mockImplementation((input) =>
    Promise.resolve(
      String(input).startsWith("/ready")
        ? jsonResponse(200, {
            status: "ready",
            checks: { database: "ok", engine: { name: "db", status: "ok" } },
          })
        : jsonResponse(200, { items: [], page: 1, pageSize: 20, total: 0 }),
    ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("Layout", () => {
  it("redirects / to /schedules", () => {
    const { router } = renderRoutes(routes, "/");

    expect(router.state.location.pathname).toBe("/schedules");
  });

  it("renders the three navigation links and marks the active one", async () => {
    const { router } = renderRoutes(routes, "/schedules");
    const nav = within(screen.getByRole("navigation", { name: "Main" }));

    expect(nav.getByRole("link", { name: "Schedules" })).toHaveAttribute("aria-current", "page");
    expect(nav.getByRole("link", { name: "Create" })).not.toHaveAttribute("aria-current");
    expect(nav.getByRole("link", { name: "Push simulator" })).not.toHaveAttribute("aria-current");

    await userEvent.click(nav.getByRole("link", { name: "Push simulator" }));

    expect(router.state.location.pathname).toBe("/push-simulator");
    expect(nav.getByRole("link", { name: "Push simulator" })).toHaveAttribute("aria-current", "page");
    expect(nav.getByRole("link", { name: "Schedules" })).not.toHaveAttribute("aria-current");
  });

  it("marks Create, not Schedules, on the create form", () => {
    renderRoutes(routes, "/schedules/new");
    const nav = within(screen.getByRole("navigation", { name: "Main" }));

    expect(nav.getByRole("link", { name: "Create" })).toHaveAttribute("aria-current", "page");
    expect(nav.getByRole("link", { name: "Schedules" })).not.toHaveAttribute("aria-current");
  });

  it("shows the not-found card for an unknown path", () => {
    renderRoutes(routes, "/nowhere");

    expect(screen.getByText("Page not found")).toBeInTheDocument();
  });
});
