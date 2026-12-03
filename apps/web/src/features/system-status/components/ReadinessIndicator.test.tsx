import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadinessIndicator } from "./ReadinessIndicator";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const ready = () =>
  json(200, { status: "ready", checks: { database: "ok", engine: { name: "bullmq", status: "ok" } } });
const notReady = () =>
  json(503, {
    error: {
      code: "SERVICE_UNAVAILABLE",
      message: "Service is not ready",
      details: [{ path: "checks.database", message: "down" }],
      correlationId: "c-1",
    },
  });

function renderIndicator() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ReadinessIndicator />
    </QueryClientProvider>,
  );
}

describe("ReadinessIndicator", () => {
  it("shows 'API ready' when /ready answers 200", async () => {
    fetchMock.mockResolvedValueOnce(ready());
    renderIndicator();

    expect(await screen.findByText("API ready")).toBeInTheDocument();
  });

  it("shows 'API not ready' and the down checks on 503", async () => {
    fetchMock.mockResolvedValueOnce(notReady());
    renderIndicator();

    expect(await screen.findByText("API not ready")).toBeInTheDocument();
    expect(screen.getByText(/database/)).toBeInTheDocument();
  });

  it("shows 'API unreachable' on a network error", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderIndicator();

    expect(await screen.findByText("API unreachable")).toBeInTheDocument();
  });

  it("rechecks exactly once per click on 'Recheck'", async () => {
    fetchMock.mockResolvedValueOnce(notReady()).mockResolvedValueOnce(ready());
    renderIndicator();
    await screen.findByText("API not ready");

    await userEvent.click(screen.getByRole("button", { name: "Recheck" }));

    expect(await screen.findByText("API ready")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never polls: no extra request after 60 s (Principle IX)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock.mockResolvedValue(ready());
    renderIndicator();
    await screen.findByText("API ready");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});
