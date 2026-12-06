// 005 T074 — the push simulator (US4; FR-007, FR-050–FR-056, SC-008).
import {
  CORRELATION_ID_HEADER,
  createScheduleRequestSchemas,
  IDEMPOTENT_REPLAYED_HEADER,
} from "@sta/contracts";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RouteObject } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callsTo, routeFetch } from "@/test/fetch-routes";
import { summary, uuid } from "@/test/fixtures";
import { advanceTimers, envelope, flushTimers, jsonResponse, renderRoutes } from "@/test/render";
import { PushSimulatorPage } from "./pages/PushSimulatorPage";

const routes: RouteObject[] = [
  { path: "/push-simulator", element: <PushSimulatorPage /> },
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
const SCHEDULE = uuid(42);
const pushes = () => callsTo(fetchMock, "POST", PUSH);
const bodyOf = (n: number) => JSON.parse(String(pushes()[n]?.[1]?.body)) as Record<string, unknown>;

const created = (n = 1) =>
  jsonResponse(202, summary({ id: SCHEDULE }), {
    [IDEMPOTENT_REPLAYED_HEADER]: "false",
    [CORRELATION_ID_HEADER]: `corr-${n}`,
  });
const replayed = (n = 1) =>
  jsonResponse(200, summary({ id: SCHEDULE }), {
    [IDEMPOTENT_REPLAYED_HEADER]: "true",
    [CORRELATION_ID_HEADER]: `corr-${n}`,
  });

/** Holds every push until the test answers it. */
function holdPushes() {
  const pending: { respond: (response: Response) => void }[] = [];
  routeFetch(fetchMock, [
    {
      method: "POST",
      path: PUSH,
      handle: () => new Promise<Response>((resolve) => pending.push({ respond: resolve })),
    },
  ]);
  return pending;
}

/** Answers like the server: the first body for a key creates, the same body replays, another conflicts. */
function serveLikeServer() {
  const seen = new Map<string, string>();
  let n = 0;
  routeFetch(fetchMock, [
    {
      method: "POST",
      path: PUSH,
      handle: (_url, init) => {
        n += 1;
        const body = JSON.parse(String(init?.body)) as { idempotencyKey: string };
        const text = String(init?.body);
        const known = seen.get(body.idempotencyKey);
        if (known === undefined) {
          seen.set(body.idempotencyKey, text);
          return created(n);
        }
        return known === text ? replayed(n) : envelope(409, "IDEMPOTENCY_KEY_CONFLICT", "conflict");
      },
    },
  ]);
}

const sendButton = () => screen.getByRole("button", { name: /^(Send|Sending…)$/ });
const resultRows = () =>
  within(screen.getByRole("table", { name: "Push results" }))
    .getAllByRole("row")
    .slice(1);
const setCount = (value: string) => fireEvent.change(screen.getByLabelText("Count"), { target: { value } });

function renderPage() {
  const user = userEvent.setup();
  return { user, ...renderRoutes(routes, "/push-simulator") };
}

describe("PushSimulatorPage", () => {
  it("opens prefilled with a valid push: fresh sim- key, dashboard-sim, count 5, one after another", async () => {
    serveLikeServer();
    const { user } = renderPage();

    expect((screen.getByLabelText("Idempotency key") as HTMLInputElement).value).toMatch(
      /^sim-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(screen.getByLabelText("Source")).toHaveValue("dashboard-sim");
    expect(screen.getByLabelText("Count")).toHaveValue(5);
    expect(screen.getByRole("radio", { name: "One after another" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Email" })).toBeChecked();
    expect(screen.getByText("demo@example.test")).toBeInTheDocument();

    setCount("1");
    await user.click(sendButton());
    await waitFor(() => expect(pushes()).toHaveLength(1));
    expect(createScheduleRequestSchemas().push.safeParse(bodyOf(0)).success).toBe(true);
    expect(bodyOf(0)).toMatchObject({ source: "dashboard-sim", type: "EMAIL" });
  });

  it("one after another: strictly serialized; 1 created then replays; idempotency held", async () => {
    const pending = holdPushes();
    const { user } = renderPage();

    await user.click(sendButton());
    for (let i = 0; i < 5; i += 1) {
      await waitFor(() => expect(pending).toHaveLength(i + 1));
      // The next request is only sent after this one is answered.
      expect(pushes()).toHaveLength(i + 1);
      await act(async () => pending[i]!.respond(i === 0 ? created(1) : replayed(i + 1)));
    }

    await waitFor(() => expect(resultRows()).toHaveLength(5));
    const rows = resultRows();
    expect(rows[0]).toHaveTextContent("Created");
    for (const row of rows.slice(1)) expect(row).toHaveTextContent("Replayed");
    expect(screen.getByText("Idempotency held: one schedule for this key")).toBeInTheDocument();
    expect(
      screen.getByText(/Sent 5 · Created 1 · Replayed 4 · Conflict 0 · Error 0 · Distinct schedules 1/),
    ).toBeInTheDocument();
  });

  it("all at once: every request is sent before any answer; the table stays in sending order", async () => {
    const pending = holdPushes();
    const { user } = renderPage();

    await user.click(screen.getByRole("radio", { name: "All at once" }));
    await user.click(sendButton());
    await waitFor(() => expect(pending).toHaveLength(5));

    for (const i of [2, 0, 4, 1, 3]) {
      await act(async () => pending[i]!.respond(i === 2 ? created(i + 1) : replayed(i + 1)));
    }

    await waitFor(() => expect(resultRows()).toHaveLength(5));
    const rows = resultRows();
    rows.forEach((row, i) => expect(within(row).getAllByRole("cell")[0]).toHaveTextContent(String(i + 1)));
    expect(rows[2]).toHaveTextContent("Created");
    expect(rows.filter((row) => row.textContent?.includes("Created"))).toHaveLength(1);
    expect(within(rows[0]!).getByText("corr-1")).toBeInTheDocument();
  });

  it("disables Send, Count, Mode and New key while a batch is in flight; a second click starts nothing (FR-007)", async () => {
    const pending = holdPushes();
    const { user } = renderPage();

    await user.click(sendButton());
    await waitFor(() => expect(pending).toHaveLength(1));

    expect(sendButton()).toBeDisabled();
    expect(sendButton()).toHaveTextContent("Sending…");
    expect(screen.getByLabelText("Count")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "All at once" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "New key" })).toBeDisabled();
    await act(async () => {
      fireEvent.click(sendButton());
    });
    expect(pushes()).toHaveLength(1);

    for (let i = 0; i < 5; i += 1) {
      await waitFor(() => expect(pending).toHaveLength(i + 1));
      await act(async () => pending[i]!.respond(i === 0 ? created() : replayed()));
    }
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(pushes()).toHaveLength(5);
  });

  it("shows conflict rows when the input changes under the same key", async () => {
    serveLikeServer();
    const { user } = renderPage();
    setCount("1");
    await user.click(sendButton());
    await waitFor(() => expect(resultRows()[0]).toHaveTextContent("Created"));

    await user.type(screen.getByLabelText("Subject"), " changed");
    setCount("2");
    await user.click(sendButton());

    await waitFor(() => expect(resultRows()).toHaveLength(2));
    for (const row of resultRows()) {
      expect(row).toHaveTextContent("Conflict");
      expect(row).toHaveTextContent("IDEMPOTENCY_KEY_CONFLICT");
    }
    expect(screen.getByText("Idempotency held: no schedule created")).toBeInTheDocument();
  });

  it("lets a replay through after the time has passed, with a warning (US4-AS5)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-04T00:00:00.000Z"));
    serveLikeServer();
    renderRoutes(routes, "/push-simulator");
    setCount("1");

    fireEvent.click(sendButton());
    await flushTimers();
    await flushTimers();
    expect(resultRows()[0]).toHaveTextContent("Created");

    await advanceTimers(11 * 60_000);
    expect(screen.getByText(/This time has passed/)).toBeInTheDocument();
    expect(sendButton()).toBeEnabled();

    fireEvent.click(sendButton());
    await flushTimers();
    await flushTimers();
    expect(pushes()).toHaveLength(2);
    expect(resultRows()[0]).toHaveTextContent("Replayed");
  });

  it("New key generates another sim- key and clears the results", async () => {
    serveLikeServer();
    const { user } = renderPage();
    const before = (screen.getByLabelText("Idempotency key") as HTMLInputElement).value;
    setCount("1");
    await user.click(sendButton());
    await waitFor(() => expect(resultRows()).toHaveLength(1));

    await user.click(screen.getByRole("button", { name: "New key" }));

    const after = (screen.getByLabelText("Idempotency key") as HTMLInputElement).value;
    expect(after).toMatch(/^sim-/);
    expect(after).not.toBe(before);
    expect(screen.queryByRole("table", { name: "Push results" })).not.toBeInTheDocument();
  });

  it("blocks the send when the source is invalid", async () => {
    serveLikeServer();
    const { user } = renderPage();

    await user.clear(screen.getByLabelText("Source"));
    await user.type(screen.getByLabelText("Source"), "has space");
    await user.click(sendButton());

    await waitFor(() => expect(screen.getByLabelText("Source")).toHaveAttribute("aria-invalid", "true"));
    expect(pushes()).toHaveLength(0);
  });

  it("limits the count to 1–20", () => {
    renderPage();

    setCount("25");
    expect(screen.getByLabelText("Count")).toHaveValue(20);
    setCount("0");
    expect(screen.getByLabelText("Count")).toHaveValue(1);
  });

  it("links each answer's schedule to its detail screen", async () => {
    serveLikeServer();
    const { user } = renderPage();
    setCount("2");
    await user.click(sendButton());
    await waitFor(() => expect(resultRows()).toHaveLength(2));

    const links = within(screen.getByRole("table", { name: "Push results" })).getAllByRole("link");
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute("href", `/schedules/${SCHEDULE}`);
  });
});
