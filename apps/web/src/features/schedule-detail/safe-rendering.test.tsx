// 005 T036 — SC-012, research R12: hostile schedule content stays text; nothing runs or loads.
import type { RouteObject } from "react-router";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routeFetch } from "@/test/fetch-routes";
import { detail, page, runView, uuid } from "@/test/fixtures";
import { jsonResponse, renderRoutes } from "@/test/render";
import { ScheduleDetailPage } from "./pages/ScheduleDetailPage";

const ID = uuid(9);
const HOSTILE_BODY = '<script>alert(1)</script><img src=https://example.com/x.png onerror="alert(2)">';
const HOSTILE_PREVIEW = "<iframe src=https://example.com></iframe><b>bold</b>";
const HOSTILE_ERROR = "<img src=x onerror=alert(3)>failed";

const routes: RouteObject[] = [{ path: "/schedules/:id", element: <ScheduleDetailPage /> }];
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

function serve(schedule: ReturnType<typeof detail>, runs: ReturnType<typeof runView>[]) {
  routeFetch(fetchMock, [
    { method: "GET", path: new RegExp(`^/api/schedules/${ID}$`), handle: () => jsonResponse(200, schedule) },
    {
      method: "GET",
      path: new RegExp(`^/api/schedules/${ID}/runs$`),
      handle: () => jsonResponse(200, page(runs)),
    },
  ]);
}

const noLiveMarkup = (container: HTMLElement) =>
  expect(container.querySelector("script, img, iframe, object, embed")).toBeNull();

describe("safe rendering (SC-012)", () => {
  it("shows an HTML email body as its source, labelled, without creating elements", async () => {
    serve(
      detail({
        id: ID,
        type: "EMAIL",
        payload: {
          to: ["a@example.test"],
          cc: [],
          bcc: [],
          subject: "<b>Hi</b>",
          body: HOSTILE_BODY,
          isHtml: true,
        },
      }),
      [],
    );
    const { container } = renderRoutes(routes, `/schedules/${ID}`);

    expect(await screen.findByText(HOSTILE_BODY)).toBeInTheDocument();
    expect(screen.getByText("HTML source")).toBeInTheDocument();
    expect(screen.getByText("<b>Hi</b>")).toBeInTheDocument();
    noLiveMarkup(container);
  });

  it("shows a file preview holding HTML, and an error message holding markup, as text", async () => {
    serve(
      detail({
        id: ID,
        type: "FILE_READ",
        payload: { path: "in/page.html", encoding: "utf8", previewChars: 500 },
      }),
      [
        runView({
          id: uuid(91),
          status: "success",
          nextAttemptAt: null,
          result: {
            path: "in/page.html",
            sizeBytes: 50,
            mimeType: "text/html",
            lineCount: 1,
            sha256: "c".repeat(64),
            preview: HOSTILE_PREVIEW,
          },
        }),
        runView({
          id: uuid(92),
          status: "failed",
          nextAttemptAt: null,
          lastError: { code: "EXECUTOR_ERROR", message: HOSTILE_ERROR, retryable: false },
        }),
      ],
    );
    const { container } = renderRoutes(routes, `/schedules/${ID}`);

    expect(await screen.findByText(`EXECUTOR_ERROR: ${HOSTILE_ERROR}`)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: /Show attempts/ })[0]!);
    expect(screen.getByText(HOSTILE_PREVIEW)).toBeInTheDocument();
    noLiveMarkup(container);
    expect(container.querySelector("b")).toBeNull();
  });
});
