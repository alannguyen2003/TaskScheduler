import type { IncomingHttpHeaders } from "node:http";
import { AlsCorrelationContext } from "@sta/infrastructure";
import { describe, expect, it } from "vitest";
import { createCorrelationMiddleware, createCorrelationRebind } from "./correlation.middleware.js";

// Inline stub (analysis L3: no shared IdGenerator fake).
const ids = { next: () => "gen-1" };

function fakeRequest(headers: IncomingHttpHeaders) {
  return { headers };
}

function fakeResponse() {
  const headers = new Map<string, string>();
  return {
    headers,
    setHeader: (name: string, value: string) => void headers.set(name.toLowerCase(), value),
    getHeader: (name: string) => headers.get(name.toLowerCase()),
  };
}

function runMiddleware(headers: IncomingHttpHeaders) {
  const context = new AlsCorrelationContext();
  const middleware = createCorrelationMiddleware(context, ids);
  const res = fakeResponse();
  let seenInNext: string | undefined;
  let headerAtNext: string | undefined;
  middleware(fakeRequest(headers), res, () => {
    seenInNext = context.currentId();
    headerAtNext = res.getHeader("X-Correlation-Id");
  });
  return { res, seenInNext, headerAtNext };
}

describe("createCorrelationMiddleware", () => {
  it("reuses a valid incoming X-Correlation-Id", () => {
    const { res, seenInNext } = runMiddleware({ "x-correlation-id": "demo-123" });

    expect(res.getHeader("X-Correlation-Id")).toBe("demo-123");
    expect(seenInNext).toBe("demo-123");
  });

  it("generates an id when the header is missing", () => {
    const { res, seenInNext } = runMiddleware({});

    expect(res.getHeader("X-Correlation-Id")).toBe("gen-1");
    expect(seenInNext).toBe("gen-1");
  });

  it.each([
    ["a tab", "bad\tvalue"],
    ["129 characters", "x".repeat(129)],
    ["an empty value", ""],
  ])("replaces an incoming id containing %s", (_label, value) => {
    const { res } = runMiddleware({ "x-correlation-id": value });

    expect(res.getHeader("X-Correlation-Id")).toBe("gen-1");
  });

  it("replaces a repeated header (array value)", () => {
    const { res } = runMiddleware({ "x-correlation-id": ["a", "b"] });

    expect(res.getHeader("X-Correlation-Id")).toBe("gen-1");
  });

  it("sets the response header before next() runs, and runs next() inside the context", () => {
    const { headerAtNext, seenInNext } = runMiddleware({ "x-correlation-id": "demo-123" });

    expect(headerAtNext).toBe("demo-123");
    expect(seenInNext).toBe("demo-123");
  });
});

describe("createCorrelationRebind", () => {
  it("re-enters the context with the id already on the response (after body parsing)", () => {
    const context = new AlsCorrelationContext();
    const res = fakeResponse();
    res.setHeader("X-Correlation-Id", "demo-456");
    let seen: string | undefined;

    createCorrelationRebind(context)(fakeRequest({}), res, () => {
      seen = context.currentId();
    });

    expect(seen).toBe("demo-456");
  });
});
