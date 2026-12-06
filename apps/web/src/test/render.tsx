import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router";
import { vi } from "vitest";
import { Toaster } from "@/shared/ui/sonner";

/** A client like the app's, without retries, so error states show at once. */
export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: false, gcTime: Infinity },
      mutations: { retry: false },
    },
  });
}

/** Renders `routes` in a memory data router at `path`, with Query and the toaster. */
export function renderRoutes(routes: RouteObject[], path: string, client = createTestQueryClient()) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>,
  );
  return { ...view, router, client };
}

export const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

export const envelope = (
  status: number,
  code: string,
  message: string,
  details?: { path: string; message: string }[],
  correlationId = "corr-err",
) =>
  jsonResponse(status, {
    error: { code, message, ...(details ? { details } : {}), correlationId },
  });

/**
 * Under fake timers: lets fetch, the query and TanStack's 0 ms notifier each take a turn. Fake
 * timers schedule a 0 ms timeout created during a tick 1 ms later, so time moves on 1 ms per turn.
 */
export const flushTimers = () =>
  act(async () => {
    for (let i = 0; i < 5; i += 1) await vi.advanceTimersByTimeAsync(1);
  });

/** Under fake timers: advances `ms`, then delivers whatever that produced. */
export async function advanceTimers(ms: number): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  await flushTimers();
}

/** Sets `document.visibilityState` and tells listeners (TanStack Query's focus manager). */
export function setVisibility(value: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
  document.dispatchEvent(new Event("visibilitychange"));
}
