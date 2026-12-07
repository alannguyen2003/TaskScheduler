// 006 T045 — the guided create form and its summary (contracts/web-ui-delta.md §4.2).
import { IDEMPOTENT_REPLAYED_HEADER } from "@sta/contracts";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RouteObject } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIELD_HELP, taskTypePresentation } from "@/shared/lib/presentation";
import { formatInstant } from "@/shared/lib/time";
import { emptyFormValues, type ScheduleFormValues } from "@/shared/schedule-form/form-values";
import { toCreateRequest } from "@/shared/schedule-form/to-request";
import { callsTo, routeFetch, type Handler } from "@/test/fetch-routes";
import { summary, uuid } from "@/test/fixtures";
import { advanceTimers, envelope, flushTimers, jsonResponse, renderRoutes } from "@/test/render";
import { CreateSchedulePage } from "./pages/CreateSchedulePage";

const routes: RouteObject[] = [
  { path: "/schedules", element: <p>list screen</p> },
  { path: "/schedules/new", element: <CreateSchedulePage /> },
  { path: "/schedules/:id", element: <p>detail screen</p> },
];

const PREVIEW = /^\/api\/cron-preview$/;
const POST = /^\/api\/schedules$/;
const OCCURRENCES = [1, 2, 3, 4, 5].map((day) => `2027-03-0${day + 4}T01:00:00.000Z`);

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const readyPreview: Handler = (url) =>
  jsonResponse(200, {
    cronExpr: url.searchParams.get("cronExpr"),
    timezone: url.searchParams.get("timezone"),
    description: "At 08:00, Monday through Friday",
    occurrences: OCCURRENCES,
  });

function serve(preview: Handler = readyPreview) {
  routeFetch(fetchMock, [
    { method: "GET", path: PREVIEW, handle: preview },
    {
      method: "POST",
      path: POST,
      handle: () => jsonResponse(201, summary({ id: uuid(5) }), { [IDEMPOTENT_REPLAYED_HEADER]: "false" }),
    },
  ]);
}

const summaryRegion = () => screen.getByRole("region", { name: "Summary" });

async function typeRecurringRule() {
  fireEvent.click(screen.getByRole("radio", { name: "Recurring" }));
  await flushTimers();
  fireEvent.change(screen.getByLabelText("Rule"), { target: { value: "0 8 * * 1-5" } });
  await advanceTimers(400);
}

/** True when `element` or one of its ancestors (up to `stop`) holds a decorative icon. */
function besideIcon(element: HTMLElement, stop: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node !== null && node !== stop; node = node.parentElement) {
    if (node.querySelector('svg[aria-hidden="true"]') !== null) return true;
  }
  return false;
}

describe("CreateSchedulePage — type cards", () => {
  it("describes each type and restates the choice in the summary", async () => {
    serve();
    const user = userEvent.setup();
    renderRoutes(routes, "/schedules/new");
    const fileRead = screen.getByRole("radio", { name: "File read" });

    expect(fileRead).toHaveAccessibleDescription(taskTypePresentation("FILE_READ").description);

    await user.click(fileRead);
    expect(within(summaryRegion()).getByText("File read")).toBeInTheDocument();
  });
});

describe("CreateSchedulePage — recurring summary", () => {
  beforeEach(() => vi.useFakeTimers());

  it("shows the preview's description and next runs without asking again", async () => {
    serve();
    renderRoutes(routes, "/schedules/new");
    await flushTimers();

    await typeRecurringRule();

    const region = summaryRegion();
    expect(within(region).getByText("At 08:00, Monday through Friday")).toBeInTheDocument();
    for (const iso of OCCURRENCES.slice(0, 3)) {
      expect(within(region).getByText(formatInstant(iso))).toBeInTheDocument();
    }
    expect(within(region).queryByText(formatInstant(OCCURRENCES[3] as string))).toBeNull();
    expect(callsTo(fetchMock, "GET", PREVIEW)).toHaveLength(1);
  });

  it("shows a refused rule as an alert-styled notice and says so in the summary", async () => {
    serve(() => envelope(400, "INVALID_CRON_EXPRESSION", "bad rule"));
    renderRoutes(routes, "/schedules/new");
    await flushTimers();

    await typeRecurringRule();

    const preview = screen.getByRole("region", { name: "Preview" });
    const invalid = within(preview).getByText(/^Invalid:/);
    expect(besideIcon(invalid, preview)).toBe(true);
    expect(within(summaryRegion()).getByText("Rule not valid")).toBeInTheDocument();
  });
});

describe("CreateSchedulePage — help", () => {
  it("explains the rule, timezone, max attempts and timeout", async () => {
    serve();
    const user = userEvent.setup();
    renderRoutes(routes, "/schedules/new");
    await user.click(screen.getByRole("radio", { name: "Recurring" }));
    await user.click(screen.getByRole("button", { name: "Advanced settings" }));

    for (const help of [FIELD_HELP.rule, FIELD_HELP.timezone, FIELD_HELP.maxAttempts, FIELD_HELP.timeoutMs]) {
      await user.click(screen.getByRole("button", { name: `About ${help.term}` }));
      expect(await screen.findByText(help.text)).toBeInTheDocument();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByText(help.text)).toBeNull());
    }
  });
});

describe("CreateSchedulePage — submit", () => {
  it("has one Create schedule button, in the summary, and sends the 005 request", async () => {
    serve();
    const user = userEvent.setup();
    renderRoutes(routes, "/schedules/new");

    const buttons = screen.getAllByRole("button", { name: "Create schedule" });
    expect(buttons).toHaveLength(1);
    expect(summaryRegion()).toContainElement(buttons[0] as HTMLElement);

    const runAt = (screen.getByLabelText("Run at") as HTMLInputElement).value;
    await user.type(screen.getByLabelText("To"), "a@example.test{Enter}");
    await user.type(screen.getByLabelText("Subject"), "Hi");
    await user.type(screen.getByLabelText("Body"), "Hello");
    await act(async () => {
      await user.click(screen.getByRole("button", { name: "Create schedule" }));
    });

    await waitFor(() => expect(callsTo(fetchMock, "POST", POST)).toHaveLength(1));
    const base = emptyFormValues();
    const expected: ScheduleFormValues = {
      ...base,
      timing: { ...base.timing, localDateTime: runAt },
      payload: { ...base.payload, to: ["a@example.test"], subject: "Hi", body: "Hello" },
    };
    const sent = JSON.parse(String(callsTo(fetchMock, "POST", POST)[0]?.[1]?.body)) as unknown;
    expect(sent).toEqual(toCreateRequest(expected));
  });
});

describe("CreateSchedulePage — sections", () => {
  it("shows the four numbered sections in order", () => {
    serve();
    renderRoutes(routes, "/schedules/new");

    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent)
      .filter((text) => ["Task type", "Task details", "Timing", "Advanced"].includes(text ?? ""));
    expect(headings).toEqual(["Task type", "Task details", "Timing", "Advanced"]);
  });
});
