// 006 T066 — the side-by-side push simulator (contracts/web-ui-delta.md §4.4).
import { CORRELATION_ID_HEADER, IDEMPOTENT_REPLAYED_HEADER } from "@sta/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RouteObject } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callsTo, routeFetch } from "@/test/fetch-routes";
import { summary, uuid } from "@/test/fixtures";
import { advanceTimers, envelope, jsonResponse, renderRoutes } from "@/test/render";
import { PushSimulatorPage } from "./pages/PushSimulatorPage";

// Helpers copied from the 005 test on purpose: that file is not imported from (tasks.md T066).

const routes: RouteObject[] = [
  { path: "/push-simulator", element: <PushSimulatorPage /> },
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

const PUSH = /^\/api\/schedules\/push$/;
const pushes = () => callsTo(fetchMock, "POST", PUSH);

const answerWith = (status: number, id: string, replayedHeader: "true" | "false", n: number) =>
  jsonResponse(status, summary({ id }), {
    [IDEMPOTENT_REPLAYED_HEADER]: replayedHeader,
    [CORRELATION_ID_HEADER]: `corr-${n}`,
  });

/** The first body for a key creates, the same body replays, another conflicts. */
function serveLikeServer() {
  const seen = new Map<string, string>();
  let n = 0;
  routeFetch(fetchMock, [
    {
      method: "POST",
      path: PUSH,
      handle: (_url, init) => {
        n += 1;
        const text = String(init?.body);
        const { idempotencyKey } = JSON.parse(text) as { idempotencyKey: string };
        const known = seen.get(idempotencyKey);
        if (known === undefined) {
          seen.set(idempotencyKey, text);
          return answerWith(202, uuid(42), "false", n);
        }
        return known === text
          ? answerWith(200, uuid(42), "true", n)
          : envelope(409, "IDEMPOTENCY_KEY_CONFLICT", "conflict");
      },
    },
  ]);
}

/** A broken server: every push creates a new schedule. */
function serveDuplicates() {
  let n = 0;
  routeFetch(fetchMock, [
    {
      method: "POST",
      path: PUSH,
      handle: () => {
        n += 1;
        return answerWith(202, uuid(100 + n), "false", n);
      },
    },
  ]);
}

const sendButton = () => screen.getByRole("button", { name: /^(Send|Sending…)$/ });
const stepTwo = () => screen.getByRole("button", { name: /^Payload and timing/ });
const setCount = (value: string) => fireEvent.change(screen.getByLabelText("Count"), { target: { value } });

describe("PushSimulatorPage — layout", () => {
  it("explains idempotent push in a status callout", () => {
    serveLikeServer();
    renderRoutes(routes, "/push-simulator");

    const callouts = screen
      .getAllByRole("status")
      .filter((el) =>
        /several pushes that share one key must create one schedule/i.test(el.textContent ?? ""),
      );
    expect(callouts).toHaveLength(1);
  });

  it("collapses payload and timing by default, keeping its fields mounted", () => {
    serveLikeServer();
    renderRoutes(routes, "/push-simulator");
    const trigger = stepTwo();

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    const panel = document.getElementById(trigger.getAttribute("aria-controls") as string) as HTMLElement;
    expect(panel).toHaveAttribute("data-state", "closed");
    expect(within(panel).getByLabelText("Subject")).toBeInTheDocument();
  });

  it("opens payload and timing when a field inside has an error", async () => {
    serveLikeServer();
    const user = userEvent.setup();
    renderRoutes(routes, "/push-simulator");

    await user.clear(screen.getByLabelText("Subject"));
    await user.click(sendButton());

    await waitFor(() => expect(stepTwo()).toHaveAttribute("aria-expanded", "true"));
    expect(pushes()).toHaveLength(0);
  });

  it("says no pushes were sent before the first batch", () => {
    serveLikeServer();
    renderRoutes(routes, "/push-simulator");

    expect(screen.getByText("No pushes sent yet")).toBeInTheDocument();
  });
});

describe("PushSimulatorPage — results", () => {
  it("shows the figures and Passed for a held run", async () => {
    serveLikeServer();
    const user = userEvent.setup();
    renderRoutes(routes, "/push-simulator");

    await user.click(sendButton());
    await waitFor(() => expect(pushes()).toHaveLength(5));
    await waitFor(() => expect(sendButton()).toBeEnabled());

    const figures = screen.getByRole("group", { name: "Result figures" });
    for (const [label, value] of [
      ["Sent", "5"],
      ["Created", "1"],
      ["Replayed", "4"],
      ["Errors", "0"],
    ] as const) {
      expect(within(figures).getByText(label).parentElement).toHaveTextContent(
        new RegExp(`^${label}\\s*${value}`),
      );
    }
    expect(screen.getByText("Passed")).toBeInTheDocument();
    expect(screen.getByText("Expected: 1 created, 4 replayed")).toBeInTheDocument();
  });

  it("shows Not passed when the pushes named different schedules", async () => {
    serveDuplicates();
    const user = userEvent.setup();
    renderRoutes(routes, "/push-simulator");
    setCount("2");

    await user.click(sendButton());
    await waitFor(() => expect(pushes()).toHaveLength(2));

    expect(await screen.findByText("Not passed")).toBeInTheDocument();
  });
});

describe("PushSimulatorPage — past once time", () => {
  it("says the time has passed in the collapsed trigger without opening it", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-04T00:00:00.000Z"));
    serveLikeServer();
    renderRoutes(routes, "/push-simulator");

    await advanceTimers(11 * 60_000);

    expect(stepTwo()).toHaveAccessibleName(expect.stringContaining("time has passed"));
    expect(stepTwo()).toHaveAttribute("aria-expanded", "false");
  });
});
