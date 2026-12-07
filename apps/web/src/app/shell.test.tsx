// 006 T025 — the sidebar shell (contracts/web-ui-delta.md §2; I-1, I-2, I-17).
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detail, uuid } from "@/test/fixtures";
import { jsonResponse, renderRoutes } from "@/test/render";
import { routes } from "./router";

const DETAIL_PATH = `/schedules/${uuid(1)}`;
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation((input) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname.startsWith("/ready")) {
      return Promise.resolve(
        jsonResponse(200, {
          status: "ready",
          checks: { database: "ok", engine: { name: "db", status: "ok" } },
        }),
      );
    }
    if (/^\/api\/schedules\/[^/]+$/.test(url.pathname)) return Promise.resolve(jsonResponse(200, detail()));
    return Promise.resolve(jsonResponse(200, { items: [], page: 1, pageSize: 20, total: 0 }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const ALL_PATHS = ["/schedules", "/schedules/new", DETAIL_PATH, "/push-simulator", "/nowhere"];

describe("Shell", () => {
  it.each(ALL_PATHS)("has one Main nav and one Schedules link on %s", async (path) => {
    renderRoutes(routes, path);
    if (path === DETAIL_PATH) await screen.findByRole("heading", { level: 1, name: "Email schedule" });

    expect(screen.getAllByRole("navigation", { name: "Main" })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: "Schedules" })).toHaveLength(1);
  });

  it("groups the nav items and hides their icons", () => {
    renderRoutes(routes, "/schedules");
    const nav = screen.getByRole("navigation", { name: "Main" });

    expect(within(nav).getByText("Scheduling")).toBeInTheDocument();
    expect(within(nav).getByText("Tools")).toBeInTheDocument();
    const icons = nav.querySelectorAll("svg");
    expect(icons.length).toBeGreaterThan(0);
    icons.forEach((icon) => expect(icon).toHaveAttribute("aria-hidden", "true"));
  });

  it("keeps Schedules current on a detail page", async () => {
    renderRoutes(routes, DETAIL_PATH);
    const nav = within(screen.getByRole("navigation", { name: "Main" }));

    expect(nav.getByRole("link", { name: "Schedules" })).toHaveAttribute("aria-current", "page");
    expect(nav.getByRole("link", { name: "Create" })).not.toHaveAttribute("aria-current");
    await screen.findByRole("heading", { level: 1, name: "Email schedule" });
  });

  it("offers a skip link to the main content", () => {
    renderRoutes(routes, "/schedules");

    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
  });

  it("opens and closes the small-screen navigation, returning focus to the menu button", async () => {
    const user = userEvent.setup();
    const { router } = renderRoutes(routes, "/schedules");
    const menu = screen.getByRole("button", { name: "Open navigation" });
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(menu).toHaveAttribute("aria-controls", "sidebar");

    await user.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
    expect(menu).toHaveAccessibleName("Close navigation");

    await user.keyboard("{Escape}");
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(menu).toHaveFocus();

    await user.click(menu);
    await user.click(screen.getByTestId("sidebar-backdrop"));
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(menu).toHaveFocus();

    await user.click(menu);
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    await user.click(nav.getByRole("link", { name: "Push simulator" }));
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(router.state.location.pathname).toBe("/push-simulator");
  });

  it("shows readiness in the sidebar", async () => {
    renderRoutes(routes, "/schedules");
    const sidebar = document.getElementById("sidebar") as HTMLElement;

    expect(sidebar.tagName).toBe("ASIDE");
    expect(await within(sidebar).findByText("API ready")).toBeInTheDocument();
  });

  it.each(["/schedules", DETAIL_PATH, "/push-simulator", "/nowhere"])(
    "offers New schedule on %s",
    async (path) => {
      renderRoutes(routes, path);

      expect(await screen.findByRole("link", { name: "New schedule" })).toHaveAttribute(
        "href",
        "/schedules/new",
      );
    },
  );

  it("offers no New schedule link on the create form", () => {
    renderRoutes(routes, "/schedules/new");

    expect(screen.queryByRole("link", { name: "New schedule" })).toBeNull();
  });

  it.each(["/schedules/new", DETAIL_PATH])("leads back to all schedules from %s", async (path) => {
    renderRoutes(routes, path);
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });

    expect(within(crumbs).getByRole("link", { name: "All schedules" })).toHaveAttribute("href", "/schedules");
  });

  it("explains an unknown address and leads back", () => {
    renderRoutes(routes, "/nowhere");

    expect(screen.getByText("Page not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to schedules" })).toHaveAttribute("href", "/schedules");
  });
});
