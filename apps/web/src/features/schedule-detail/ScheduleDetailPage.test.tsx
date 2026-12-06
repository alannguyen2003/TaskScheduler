// 005 T034 — the schedule detail screen (US2; FR-005, FR-007, FR-020–FR-028).
import type { RunView, ScheduleDetail } from "@sta/contracts";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RouteObject } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callsTo, routeFetch } from "@/test/fetch-routes";
import { detail, page, runSummary, runView, summary, uuid } from "@/test/fixtures";
import {
  advanceTimers,
  envelope,
  flushTimers,
  jsonResponse,
  renderRoutes,
  setVisibility,
} from "@/test/render";
import { ScheduleDetailPage } from "./pages/ScheduleDetailPage";

const ID = uuid(5);
const DETAIL_PATH = new RegExp(`^/api/schedules/${ID}$`);
const RUNS_PATH = new RegExp(`^/api/schedules/${ID}/runs$`);

const routes: RouteObject[] = [
  { path: "/schedules/:id", element: <ScheduleDetailPage /> },
  { path: "/schedules", element: <p>schedules list</p> },
];

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  setVisibility("visible");
});

interface Server {
  detail: ScheduleDetail | (() => Response);
  runs: RunView[];
  runsTotal?: number;
  action?: (action: string) => Response | Promise<Response>;
}

function serve(initial: Server) {
  const server = { ...initial };
  routeFetch(fetchMock, [
    {
      method: "GET",
      path: DETAIL_PATH,
      handle: () =>
        typeof server.detail === "function" ? server.detail() : jsonResponse(200, server.detail),
    },
    {
      method: "GET",
      path: RUNS_PATH,
      handle: (url) =>
        jsonResponse(
          200,
          page(server.runs, {
            page: Number(url.searchParams.get("page") ?? 1),
            total: server.runsTotal ?? server.runs.length,
          }),
        ),
    },
    {
      method: "GET",
      path: /^\/api\/cron-preview$/,
      handle: (url) =>
        jsonResponse(200, {
          cronExpr: url.searchParams.get("cronExpr"),
          timezone: url.searchParams.get("timezone"),
          description: "At 08:00, Monday through Friday",
          occurrences: ["2026-12-07T01:00:00.000Z"],
        }),
    },
    {
      method: "PATCH",
      path: new RegExp(`^/api/schedules/${ID}/(pause|resume|cancel)$`),
      handle: (url) => server.action!(url.pathname.split("/").at(-1)!),
    },
  ]);
  return server;
}

const detailCalls = () => callsTo(fetchMock, "GET", DETAIL_PATH).length;
const runsCalls = () => callsTo(fetchMock, "GET", RUNS_PATH).length;
const actionCalls = () => callsTo(fetchMock, "PATCH", /.*/).length;

describe("ScheduleDetailPage — definition", () => {
  it("shows the FR-020 fields, the cron description and the overrides", async () => {
    serve({
      detail: detail({
        id: ID,
        type: "EMAIL",
        status: "active",
        timing: { kind: "cron", cronExpr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh" },
        source: "erp",
        idempotencyKey: "order-42",
        maxAttempts: 5,
        timeoutMs: 20_000,
        nextRunAt: "2026-12-07T01:00:00.000Z",
        payload: {
          to: ["ops@example.test"],
          cc: ["cc@example.test"],
          bcc: [],
          subject: "Daily",
          body: "Hi",
          isHtml: false,
        },
      }),
      runs: [],
    });
    renderRoutes(routes, `/schedules/${ID}`);

    expect(await screen.findByText("At 08:00, Monday through Friday")).toBeInTheDocument();
    expect(screen.getByText(ID)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy schedule id" })).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("0 8 * * 1-5")).toBeInTheDocument();
    expect(screen.getAllByText(/Asia\/Ho_Chi_Minh/).length).toBeGreaterThan(0);
    expect(screen.getByText("erp")).toBeInTheDocument();
    expect(screen.getByText("order-42")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.getByText("20 000 ms")).toBeInTheDocument();
    expect(screen.getByText("ops@example.test")).toBeInTheDocument();
    expect(screen.getByText("cc@example.test")).toBeInTheDocument();
    expect(screen.getByText("Daily")).toBeInTheDocument();
    expect(screen.getByText("No runs yet")).toBeInTheDocument();
  });
});

describe("ScheduleDetailPage — runs and attempts", () => {
  const failedThenOk = runView({
    id: uuid(201),
    status: "success",
    scheduledAt: "2026-12-05T01:00:00.000Z",
    nextAttemptAt: null,
    attemptCount: 2,
    result: { messageId: "<m1@mail.test>", accepted: ["ops@example.test"], rejected: [] },
    attempts: [
      {
        attemptNo: 1,
        dueAt: "2026-12-05T01:00:00.000Z",
        startedAt: "2026-12-05T01:00:01.250Z",
        finishedAt: "2026-12-05T01:00:02.000Z",
        lagMs: 1250,
        outcome: "failed",
        errorCode: "MAIL_SEND_FAILED",
        correlationId: "corr-attempt-1",
      },
      {
        attemptNo: 2,
        dueAt: "2026-12-05T01:00:32.000Z",
        startedAt: "2026-12-05T01:00:32.040Z",
        finishedAt: "2026-12-05T01:00:33.000Z",
        lagMs: 40,
        outcome: "success",
        errorCode: null,
        correlationId: "corr-attempt-2",
      },
    ],
  });
  const skipped = runView({
    id: uuid(202),
    status: "cancelled",
    scheduledAt: "2026-12-04T01:00:00.000Z",
    nextAttemptAt: null,
    cancelReason: "OVERLAP_SKIPPED",
    lastError: { code: "TASK_TIMEOUT", message: "took too long", retryable: true },
  });

  it("lists runs; expanding one shows its attempts with lag, error code and a copyable correlation id", async () => {
    serve({ detail: detail({ id: ID }), runs: [failedThenOk, skipped] });
    renderRoutes(routes, `/schedules/${ID}`);

    const table = await screen.findByRole("table", { name: "Runs" });
    expect(within(table).getByText("Skipped: the previous run was still running")).toBeInTheDocument();
    expect(within(table).getByText("TASK_TIMEOUT: took too long")).toBeInTheDocument();

    const expand = within(table).getAllByRole("button", { name: /Show attempts/ })[0]!;
    expect(expand).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(expand);
    expect(expand).toHaveAttribute("aria-expanded", "true");

    const attempts = screen.getByRole("table", { name: "Attempts" });
    expect(within(attempts).getAllByRole("row")).toHaveLength(3);
    expect(within(attempts).getByText("1 250 ms · 1.3 s")).toBeInTheDocument();
    expect(within(attempts).getByText("MAIL_SEND_FAILED")).toBeInTheDocument();
    expect(within(attempts).getByText("corr-attempt-1")).toBeInTheDocument();
    expect(within(attempts).getAllByRole("button", { name: "Copy correlation id" })).toHaveLength(2);
    // The result of the successful run, laid out for its type.
    expect(screen.getByText("<m1@mail.test>")).toBeInTheDocument();
  });

  it("pages through runs with ?runsPage", async () => {
    serve({ detail: detail({ id: ID }), runs: [failedThenOk], runsTotal: 45 });
    const { router } = renderRoutes(routes, `/schedules/${ID}?runsPage=2`);

    expect(await screen.findByText("Page 2 of 3")).toBeInTheDocument();
    const lastRunsUrl = new URL(String(callsTo(fetchMock, "GET", RUNS_PATH).at(-1)?.[0]), "http://x");
    expect(lastRunsUrl.searchParams.get("page")).toBe("2");

    await userEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(router.state.location.search).toBe("?runsPage=3");
  });
});

describe("ScheduleDetailPage — lifecycle actions", () => {
  it.each([
    ["active", ["Pause", "Cancel"], ["Resume"]],
    ["paused", ["Resume", "Cancel"], ["Pause"]],
    ["cancelled", [], ["Pause", "Resume", "Cancel"]],
    ["completed", [], ["Pause", "Resume", "Cancel"]],
  ] as const)("offers only the actions %s allows", async (status, shown, hidden) => {
    serve({ detail: detail({ id: ID, status }), runs: [] });
    renderRoutes(routes, `/schedules/${ID}`);
    await screen.findByText(ID);

    for (const name of shown) expect(screen.getByRole("button", { name })).toBeEnabled();
    for (const name of hidden) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("Cancel asks first: declining sends nothing, confirming sends one PATCH and updates the status", async () => {
    const server = serve({
      detail: detail({ id: ID, status: "active" }),
      runs: [
        runView({
          status: "pending",
          scheduledAt: "2027-01-01T00:00:00.000Z",
          nextAttemptAt: "2027-01-01T00:00:00.000Z",
        }),
      ],
      action: () => jsonResponse(200, summary({ id: ID, status: "cancelled" })),
    });
    renderRoutes(routes, `/schedules/${ID}`);
    await screen.findByText("Active");

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Cancel this schedule?");
    expect(dialog).toHaveTextContent("This is final; pending runs will be cancelled.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep schedule" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(actionCalls()).toBe(0);

    // Focus is trapped in the dialog and Esc closes it without acting (R17).
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog")).toContainElement(document.activeElement as HTMLElement);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(actionCalls()).toBe(0);

    server.detail = detail({ id: ID, status: "cancelled" });
    server.runs = [runView({ status: "cancelled", cancelReason: "USER_CANCELLED", nextAttemptAt: null })];
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel schedule" }),
    );

    expect(await screen.findByText("Cancelled", { selector: "header span" })).toBeInTheDocument();
    expect(actionCalls()).toBe(1);
    expect(await screen.findByText("Cancelled by the user")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  });

  it("Pause updates the status and the next run without a reload", async () => {
    const server = serve({
      detail: detail({ id: ID, status: "active", nextRunAt: "2027-01-01T00:00:00.000Z" }),
      runs: [],
      action: () => jsonResponse(200, summary({ id: ID, status: "paused", nextRunAt: null })),
    });
    renderRoutes(routes, `/schedules/${ID}`);
    await screen.findByText("Active");
    server.detail = detail({ id: ID, status: "paused", nextRunAt: null });

    await userEvent.click(screen.getByRole("button", { name: "Pause" }));

    expect(await screen.findByText("Paused", { selector: "header span" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(within(screen.getByRole("definition", { name: "Next run" })).getByText("—")).toBeInTheDocument();
  });

  it("shows a refusal in plain words and refetches the detail (FR-026)", async () => {
    const server = serve({
      detail: detail({ id: ID, status: "active" }),
      runs: [],
      action: () =>
        envelope(
          409,
          "INVALID_STATE_TRANSITION",
          "Cannot pause from status cancelled",
          [
            { path: "status", message: "cancelled" },
            { path: "action", message: "pause" },
          ],
          "corr-409",
        ),
    });
    renderRoutes(routes, `/schedules/${ID}`);
    await screen.findByText("Active");
    const before = detailCalls();
    server.detail = detail({ id: ID, status: "cancelled" });

    await userEvent.click(screen.getByRole("button", { name: "Pause" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This schedule is already cancelled");
    expect(alert).toHaveTextContent("corr-409");
    expect(await screen.findByText("Cancelled", { selector: "header span" })).toBeInTheDocument();
    expect(detailCalls()).toBeGreaterThan(before);
  });

  it("a double click sends one request (FR-007)", async () => {
    let release: (response: Response) => void = () => undefined;
    serve({
      detail: detail({ id: ID, status: "active" }),
      runs: [],
      action: () => new Promise<Response>((resolve) => (release = resolve)),
    });
    renderRoutes(routes, `/schedules/${ID}`);
    await screen.findByText("Active");
    const pause = screen.getByRole("button", { name: "Pause" });

    fireEvent.click(pause);
    fireEvent.click(pause);
    await userEvent.dblClick(pause);

    expect(actionCalls()).toBe(1);
    expect(pause).toBeDisabled();
    await act(async () => release(jsonResponse(200, summary({ id: ID, status: "paused" }))));
  });
});

describe("ScheduleDetailPage — not found and errors", () => {
  it.each([
    ["an unknown id (404)", () => envelope(404, "SCHEDULE_NOT_FOUND", "Schedule not found")],
    [
      "a malformed id (400)",
      () =>
        envelope(400, "VALIDATION_ERROR", "Request validation failed", [
          { path: "id", message: "must be a UUID" },
        ]),
    ],
  ])("shows 'Schedule not found' for %s with a way back", async (_, answer) => {
    serve({ detail: answer, runs: [] });
    const { router } = renderRoutes(routes, `/schedules/${ID}`);

    expect(await screen.findByText("Schedule not found")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Back to schedules" }));
    expect(router.state.location.pathname).toBe("/schedules");
  });

  it("keeps the data but marks it out of date when a refresh fails; actions stay usable (FR-005)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-06T10:00:00.000Z"));
    const server = serve({
      detail: detail({
        id: ID,
        status: "active",
        latestRuns: [runSummary({ status: "running", nextAttemptAt: null })],
      }),
      runs: [],
    });
    renderRoutes(routes, `/schedules/${ID}`);
    await flushTimers();
    expect(screen.getByText("Active")).toBeInTheDocument();

    server.detail = () => {
      throw new TypeError("Failed to fetch");
    };
    await advanceTimers(3000);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Cannot reach the system");
    expect(screen.getByText(/Last updated/)).toBeInTheDocument();
    expect(screen.getByText("Active").closest("[data-stale]")).toHaveAttribute("data-stale", "true");
    expect(screen.getByRole("button", { name: "Pause" })).toBeEnabled();
  });
});

describe("ScheduleDetailPage — refresh policy (FR-027)", () => {
  const NOW = Date.parse("2026-12-06T10:00:00.000Z");
  const inMs = (ms: number) => new Date(NOW + ms).toISOString();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it("with only a pending run due in 90 s: silent for 60 s, then one wake-up at about 91 s", async () => {
    const pending = runSummary({ status: "pending", scheduledAt: inMs(90_000), nextAttemptAt: inMs(90_000) });
    serve({ detail: detail({ id: ID, latestRuns: [pending] }), runs: [runView(pending)] });
    renderRoutes(routes, `/schedules/${ID}`);
    await flushTimers();
    expect(detailCalls()).toBe(1);

    await advanceTimers(60_000);
    expect(detailCalls()).toBe(1);
    expect(runsCalls()).toBe(1);

    await advanceTimers(31_500);
    expect(detailCalls()).toBe(2);
  });

  it("polls every 3 s while a run is running, keeping expanded runs expanded", async () => {
    const running = runView({
      id: uuid(301),
      status: "running",
      nextAttemptAt: null,
      attempts: [
        {
          attemptNo: 1,
          dueAt: inMs(-1000),
          startedAt: inMs(-900),
          finishedAt: null,
          lagMs: 100,
          outcome: "running",
          errorCode: null,
          correlationId: "corr-r1",
        },
      ],
    });
    const { attempts: _attempts, ...runningSummary } = running;
    const server = serve({ detail: detail({ id: ID, latestRuns: [runningSummary] }), runs: [running] });
    renderRoutes(routes, `/schedules/${ID}`);
    await flushTimers();
    fireEvent.click(screen.getByRole("button", { name: /Show attempts/ }));
    expect(screen.getByRole("table", { name: "Attempts" })).toBeInTheDocument();
    expect(screen.getByText("Updating every few seconds")).toBeInTheDocument();

    await advanceTimers(3000);
    expect(detailCalls()).toBe(2);
    await advanceTimers(3000);
    expect(detailCalls()).toBe(3);
    expect(screen.getByRole("table", { name: "Attempts" })).toBeInTheDocument();

    const done = runView({ ...running, status: "success", result: null, attempts: running.attempts });
    server.detail = detail({ id: ID, latestRuns: [{ ...runningSummary, status: "success" }] });
    server.runs = [done];
    await advanceTimers(3000);
    const settled = detailCalls();
    await advanceTimers(30_000);
    expect(detailCalls()).toBe(settled);
    expect(screen.getByText("Up to date")).toBeInTheDocument();
  });

  it("stops while the tab is hidden", async () => {
    const running = runSummary({ status: "running", nextAttemptAt: null });
    serve({ detail: detail({ id: ID, latestRuns: [running] }), runs: [] });
    renderRoutes(routes, `/schedules/${ID}`);
    await flushTimers();

    act(() => setVisibility("hidden"));
    await advanceTimers(15_000);

    expect(detailCalls()).toBe(1);
  });
});
