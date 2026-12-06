import type { Mock } from "vitest";

export type Handler = (url: URL, init: RequestInit | undefined) => Response | Promise<Response>;

/** One fake endpoint: method, a path pattern (matched against the pathname) and its answer. */
export interface FakeRoute {
  readonly method: string;
  readonly path: RegExp;
  readonly handle: Handler;
}

/**
 * Answers `fetch` from a table of fake endpoints; an unmatched request fails the test loudly.
 * Routes are read on every call, so a test can swap a handler between requests.
 */
export function routeFetch(fetchMock: Mock<typeof fetch>, routes: FakeRoute[]): void {
  fetchMock.mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const route = routes.find(
      (candidate) => candidate.method === method && candidate.path.test(url.pathname),
    );
    if (!route) throw new Error(`Unexpected request: ${method} ${url.pathname}${url.search}`);
    return route.handle(url, init);
  });
}

/** The calls made to `method` + `path`. */
export function callsTo(fetchMock: Mock<typeof fetch>, method: string, path: RegExp) {
  return fetchMock.mock.calls.filter(([input, init]) => {
    const url = new URL(String(input), "http://localhost");
    return (init?.method ?? "GET").toUpperCase() === method && path.test(url.pathname);
  });
}
