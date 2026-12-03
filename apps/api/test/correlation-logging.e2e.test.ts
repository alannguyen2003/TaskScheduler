// T079 — one request can be traced through the logs alone (US5, FR-021–FR-026, SC-008).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type LogRecord, type TestApp } from "./support/create-test-app.js";

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEADER = "x-correlation-id";

let testApp: TestApp;
beforeAll(async () => {
  testApp = await createTestApp();
});
afterAll(async () => {
  await testApp.close();
});

/** Request completion is logged on the response's `finish`; give it a moment to land. */
async function settled(): Promise<LogRecord[]> {
  await new Promise((resolve) => setTimeout(resolve, 50));
  return testApp.logs();
}

/** Runs `send`, then returns only the records written while it was in flight. */
async function recordsDuring(send: () => Promise<unknown>): Promise<LogRecord[]> {
  const before = testApp.logs().length;
  await send();
  return (await settled()).slice(before);
}

const completions = (records: LogRecord[]) => records.filter((r) => r.event === "http.request_completed");

describe("correlation id in logs (US5)", () => {
  it("AS1: reuses a valid incoming id in the response header and on every record", async () => {
    let header: string | undefined;
    const records = await recordsDuring(async () => {
      const response = await testApp.http.get("/health").set("X-Correlation-Id", "demo-123");
      header = response.headers[HEADER];
    });

    expect(header).toBe("demo-123");
    expect(records.length).toBeGreaterThan(0);
    for (const record of records) expect(record.correlationId).toBe("demo-123");
  });

  it("AS2: generates a UUID v7 when there is none, equal to the records' id", async () => {
    let header: string | undefined;
    const records = await recordsDuring(async () => {
      header = (await testApp.http.get("/health")).headers[HEADER];
    });

    expect(header).toMatch(UUID_V7);
    expect(records.length).toBeGreaterThan(0);
    for (const record of records) expect(record.correlationId).toBe(header);
  });

  it.each([
    ["a tab", "bad\tvalue-RAW-MARKER"],
    ["129 characters", `RAW-MARKER-${"x".repeat(118)}`],
  ])("AS3: replaces an id containing %s; the raw value is logged nowhere", async (_label, raw) => {
    let header: string | undefined;
    const records = await recordsDuring(async () => {
      header = (await testApp.http.get("/health").set("X-Correlation-Id", raw)).headers[HEADER];
    });

    expect(header).toMatch(UUID_V7);
    expect(JSON.stringify(records)).not.toContain("RAW-MARKER");
    for (const record of records) expect(record.correlationId).toBe(header);
  });

  it("AS4: exactly one http.request_completed per request, with method, path, status and duration", async () => {
    const records = await recordsDuring(() => testApp.http.get("/health").set("X-Correlation-Id", "as4-ok"));

    const [completion, ...extra] = completions(records);
    expect(extra).toEqual([]);
    expect(completion).toMatchObject({
      level: "info",
      service: "api",
      correlationId: "as4-ok",
      method: "GET",
      path: "/health",
      statusCode: 200,
      msg: "request completed",
    });
    expect(typeof completion?.durationMs).toBe("number");
    // Headers are never logged as such (only through redaction).
    expect(completion).not.toHaveProperty("req");
    expect(completion).not.toHaveProperty("res");
  });

  it("AS4: a malformed JSON body (rejected before routing) still yields exactly one record", async () => {
    let status = 0;
    const records = await recordsDuring(async () => {
      const response = await testApp.http
        .post("/nope")
        .set("X-Correlation-Id", "as4-bad-json")
        .set("Content-Type", "application/json")
        .send("{bad");
      status = response.status;
    });

    const mine = completions(records).filter((r) => r.correlationId === "as4-bad-json");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ method: "POST", path: "/nope", statusCode: status });
    expect(completions(records)).toHaveLength(1);
  });

  it("AS6: Authorization and Cookie values never appear in the logs", async () => {
    const records = await recordsDuring(() =>
      testApp.http.get("/health").set("Authorization", "Bearer S3CRET").set("Cookie", "s=S3CRET"),
    );

    expect(records.length).toBeGreaterThan(0);
    expect(JSON.stringify(records)).not.toContain("S3CRET");
  });

  it("SC-008: 20 concurrent requests — filtering by each id returns only that request's records", async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `concurrent-${i}`);

    const records = await recordsDuring(() =>
      Promise.all(ids.map((id, i) => testApp.http.get(`/nope-${i}`).set("X-Correlation-Id", id))),
    );

    ids.forEach((id, i) => {
      const mine = records.filter((record) => record.correlationId === id);
      expect(mine.length, id).toBeGreaterThan(0);
      for (const record of mine) {
        if ("path" in record) expect(record.path, id).toBe(`/nope-${i}`);
      }
      expect(completions(mine), id).toHaveLength(1);
    });
    // Every record of this batch belongs to exactly one of the requests.
    for (const record of records) expect(ids).toContain(record.correlationId);
  });
});
