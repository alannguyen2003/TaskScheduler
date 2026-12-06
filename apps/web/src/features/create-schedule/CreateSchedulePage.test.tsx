// 005 T060 — the create form (US3; FR-007, FR-030, FR-036–FR-040, research R7, R16).
import { IDEMPOTENCY_KEY_HEADER, IDEMPOTENT_REPLAYED_HEADER } from "@sta/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Outlet, useParams, type RouteObject } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callsTo, routeFetch, type Handler } from "@/test/fetch-routes";
import { summary, uuid } from "@/test/fixtures";
import { envelope, jsonResponse, renderRoutes } from "@/test/render";
import { CreateSchedulePage } from "./pages/CreateSchedulePage";

function DetailStub() {
  return <p>detail of {useParams().id}</p>;
}

const routes: RouteObject[] = [
  {
    element: (
      <>
        <nav>
          <Link to="/schedules">Schedules</Link>
        </nav>
        <Outlet />
      </>
    ),
    children: [
      { path: "/schedules", element: <p>list screen</p> },
      { path: "/schedules/new", element: <CreateSchedulePage /> },
      { path: "/schedules/:id", element: <DetailStub /> },
    ],
  },
];

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const POST = /^\/api\/schedules$/;
const created = (id = uuid(5)) =>
  jsonResponse(201, summary({ id }), { [IDEMPOTENT_REPLAYED_HEADER]: "false" });

function serveCreate(handle: Handler) {
  routeFetch(fetchMock, [{ method: "POST", path: POST, handle }]);
}

const posts = () => callsTo(fetchMock, "POST", POST);
const keyOf = (n: number) => new Headers(posts()[n]?.[1]?.headers).get(IDEMPOTENCY_KEY_HEADER);
const bodyOf = (n: number) => JSON.parse(String(posts()[n]?.[1]?.body)) as Record<string, unknown>;

type User = ReturnType<typeof userEvent.setup>;

async function fillValidEmail(user: User) {
  await user.type(screen.getByLabelText("To"), "a@example.test{Enter}");
  await user.type(screen.getByLabelText("Subject"), "Hi");
  await user.type(screen.getByLabelText("Body"), "Hello");
}

const submitButton = () => screen.getByRole("button", { name: /Create schedule|Creating…/ });

function renderPage() {
  const user = userEvent.setup();
  const view = renderRoutes(routes, "/schedules/new");
  return { user, ...view };
}

describe("CreateSchedulePage", () => {
  it("shows the fields in order: type, type fields, timing, advanced (collapsed), submit", () => {
    renderPage();

    expect(screen.getByRole("heading", { name: "Create schedule" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Email" })).toBeChecked();
    expect(screen.getByLabelText("Subject")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Once" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Advanced settings" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByLabelText("Max attempts")).not.toBeInTheDocument();
  });

  it("switching type replaces the payload fields and keeps timing and advanced values (FR-030)", async () => {
    const { user } = renderPage();
    const runAt = (screen.getByLabelText("Run at") as HTMLInputElement).value;
    await user.click(screen.getByRole("button", { name: "Advanced settings" }));
    await user.type(screen.getByLabelText("Max attempts"), "5");
    await user.type(screen.getByLabelText("Subject"), "Hi");

    await user.click(screen.getByRole("radio", { name: "File read" }));

    expect(screen.queryByLabelText("Subject")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Path")).toHaveValue("");
    expect(screen.getByLabelText("Max attempts")).toHaveValue(5);
    expect(screen.getByLabelText("Run at")).toHaveValue(runAt);
  });

  it("shows every problem next to its field and sends nothing (FR-036)", async () => {
    serveCreate(() => created());
    const { user } = renderPage();

    await user.type(screen.getByLabelText("To"), "not-an-email{Enter}");
    await user.click(submitButton());

    expect(await screen.findByText("Invalid email address")).toBeInTheDocument();
    expect(screen.getByLabelText("Subject")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByText("Required").length).toBeGreaterThanOrEqual(1);
    expect(posts()).toHaveLength(0);
  });

  it("maps a 400's details to fields, unmatched ones to the form alert, and keeps the input (FR-037)", async () => {
    serveCreate(() =>
      envelope(400, "VALIDATION_ERROR", "invalid", [
        { path: "payload.subject", message: "must not contain line breaks" },
        { path: "payload.extra", message: "Unrecognized key" },
      ]),
    );
    const { user } = renderPage();
    await fillValidEmail(user);

    await user.click(submitButton());

    expect(await screen.findByText("Must not contain line breaks")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("payload.extra: Unrecognized key");
    expect(screen.getByLabelText("Subject")).toHaveValue("Hi");
  });

  it("lands on the new schedule with a toast (FR-039)", async () => {
    serveCreate(() => created(uuid(5)));
    const { user, router } = renderPage();
    await fillValidEmail(user);

    await user.click(submitButton());

    expect(await screen.findByText(`detail of ${uuid(5)}`)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/schedules/${uuid(5)}`);
    expect(await screen.findByText("Schedule created")).toBeInTheDocument();
    expect(bodyOf(0)).toMatchObject({ type: "EMAIL", payload: { to: ["a@example.test"], subject: "Hi" } });
  });

  it("treats a replay as success and says it was already created", async () => {
    serveCreate(() => jsonResponse(200, summary({ id: uuid(6) }), { [IDEMPOTENT_REPLAYED_HEADER]: "true" }));
    const { user } = renderPage();
    await fillValidEmail(user);

    await user.click(submitButton());

    expect(await screen.findByText(`detail of ${uuid(6)}`)).toBeInTheDocument();
    expect(await screen.findByText("Already created")).toBeInTheDocument();
  });

  it("sends exactly one request for a double click, and shows Creating… meanwhile (FR-007)", async () => {
    let finish!: (response: Response) => void;
    serveCreate(() => new Promise<Response>((resolve) => (finish = resolve)));
    const { user } = renderPage();
    await fillValidEmail(user);

    await user.dblClick(submitButton());

    await waitFor(() => expect(submitButton()).toBeDisabled());
    expect(submitButton()).toHaveTextContent("Creating…");
    finish(created());
    expect(await screen.findByText(`detail of ${uuid(5)}`)).toBeInTheDocument();
    expect(posts()).toHaveLength(1);
  });

  it("resends with the same key after a network failure; a new form gets a new key (R7)", async () => {
    let attempt = 0;
    serveCreate(() => {
      attempt += 1;
      if (attempt === 1) return Promise.reject(new TypeError("Failed to fetch"));
      return created(uuid(5));
    });
    const { user } = renderPage();
    await fillValidEmail(user);

    await user.click(submitButton());
    expect(await screen.findByText("Cannot reach the system")).toBeInTheDocument();
    await user.click(submitButton());
    expect(await screen.findByText(`detail of ${uuid(5)}`)).toBeInTheDocument();
    expect(keyOf(1)).toBe(keyOf(0));

    await user.click(await screen.findByRole("button", { name: "Create another" }));
    await fillValidEmail(user);
    await user.click(submitButton());
    await waitFor(() => expect(posts()).toHaveLength(3));
    expect(keyOf(2)).not.toBe(keyOf(0));
    expect(keyOf(0)).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
  });

  it("explains a key conflict and offers a new form with a new key", async () => {
    let attempt = 0;
    serveCreate(() => {
      attempt += 1;
      return attempt === 1 ? envelope(409, "IDEMPOTENCY_KEY_CONFLICT", "conflict") : created();
    });
    const { user } = renderPage();
    await fillValidEmail(user);

    await user.click(submitButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("already submitted with different input");

    await user.click(within(alert).getByRole("button", { name: "Start a new form" }));
    await user.click(submitButton());
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(keyOf(1)).not.toBe(keyOf(0));
  });

  it("asks before leaving with unsaved input (FR-040)", async () => {
    const { user, router } = renderPage();

    await user.type(screen.getByLabelText("Subject"), "draft");
    await user.click(screen.getByRole("link", { name: "Schedules" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Leave this form?" });
    // Focus moves into the dialog and Esc keeps the form (R17).
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe("/schedules/new");

    await user.click(screen.getByRole("link", { name: "Schedules" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Stay" }));
    expect(router.state.location.pathname).toBe("/schedules/new");
    expect(screen.getByLabelText("Subject")).toHaveValue("draft");

    await user.click(screen.getByRole("link", { name: "Schedules" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Leave" }));
    expect(await screen.findByText("list screen")).toBeInTheDocument();
  });

  it("leaves without asking when nothing was typed", async () => {
    const { user } = renderPage();

    await user.click(screen.getByRole("link", { name: "Schedules" }));

    expect(await screen.findByText("list screen")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
