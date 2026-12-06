// 005 T031 — GET /api/cron-preview (contracts/http-cron-preview.md): answers, refusals, and the
// preview → create parity of SC-006 with an injected FakeClock and the real cron adapter.
import { CLOCK, SCHEDULER } from "@sta/application";
import { FakeClock, RecordingScheduler } from "@sta/application/testing";
import { CronPreviewResponseSchema, ErrorEnvelopeSchema, ScheduleSummarySchema } from "@sta/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

const NOW = "2026-12-06T10:00:00.000Z";

let db: E2eDatabase;
let testApp: TestApp;
const clock = new FakeClock(NOW);

beforeAll(async () => {
  db = await startE2eDatabase();
  testApp = await createTestApp({
    config: { databaseUrl: db.databaseUrl },
    overrides: [
      { provide: SCHEDULER, useValue: new RecordingScheduler() },
      { provide: CLOCK, useValue: clock },
    ],
  });
});

afterAll(async () => {
  await testApp?.close();
  await db?.stop();
});

const preview = (query: Record<string, string>) => testApp.http.get("/api/cron-preview").query(query);

function expectError(res: { status: number; body: unknown }, code: string) {
  expect(res.status).toBe(400);
  const body = ErrorEnvelopeSchema.parse(res.body);
  expect(body.error.code).toBe(code);
  return body.error;
}

// data-model §2.1, each with the instant the clock is set to.
const FIXTURES = [
  { expr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh", now: NOW },
  { expr: "*/15 * * * *", timezone: "UTC", now: NOW },
  { expr: "0 0 1 * *", timezone: "Asia/Ho_Chi_Minh", now: NOW },
  { expr: "0 0 29 2 *", timezone: "UTC", now: NOW },
  // Two days before the 2027 spring-forward in Berlin: 02:30 does not exist on 28 March.
  { expr: "30 2 * * *", timezone: "Europe/Berlin", now: "2027-03-26T12:00:00.000Z" },
  { expr: "0 9 * * MON", timezone: "America/New_York", now: NOW },
] as const;

describe("GET /api/cron-preview — parity with POST /api/schedules (SC-006)", () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.expr} in ${fixture.timezone}`, async () => {
      clock.set(fixture.now);

      const res = await preview({ cronExpr: fixture.expr, timezone: fixture.timezone });
      expect(res.status).toBe(200);
      const body = CronPreviewResponseSchema.parse(res.body);
      expect(body.timezone).toBe(fixture.timezone);
      expect(body.description.length).toBeGreaterThan(0);
      expect(body.occurrences).toHaveLength(5);
      const times = body.occurrences.map((iso) => Date.parse(iso));
      expect(times[0]).toBeGreaterThan(Date.parse(fixture.now));
      times.slice(1).forEach((time, i) => expect(time).toBeGreaterThan(times[i]!));

      const created = await testApp.http.post("/api/schedules").send({
        type: "FILE_READ",
        payload: { path: "a.csv" },
        cronExpr: fixture.expr,
        timezone: fixture.timezone,
      });
      expect(created.status).toBe(201);
      expect(ScheduleSummarySchema.parse(created.body).nextRunAt).toBe(body.occurrences[0]);
    });
  }

  it("skips the local time a DST change removes", async () => {
    clock.set("2027-03-26T12:00:00.000Z");

    const body = CronPreviewResponseSchema.parse(
      (await preview({ cronExpr: "30 2 * * *", timezone: "Europe/Berlin" })).body,
    );

    expect(body.occurrences.slice(0, 3)).toEqual([
      "2027-03-27T01:30:00.000Z", // 02:30 CET
      "2027-03-29T00:30:00.000Z", // 02:30 CEST; 28 March has no 02:30
      "2027-03-30T00:30:00.000Z",
    ]);
  });
});

describe("GET /api/cron-preview — answers and refusals", () => {
  it("uses DEFAULT_TIMEZONE when no timezone is given, and honours count", async () => {
    clock.set(NOW);

    const res = await preview({ cronExpr: "0 8 * * 1-5", count: "3" });

    const body = CronPreviewResponseSchema.parse(res.body);
    expect(body).toMatchObject({
      cronExpr: "0 8 * * 1-5",
      timezone: "Asia/Ho_Chi_Minh",
      description: "At 08:00, Monday through Friday",
    });
    expect(body.occurrences).toEqual([
      "2026-12-07T01:00:00.000Z",
      "2026-12-08T01:00:00.000Z",
      "2026-12-09T01:00:00.000Z",
    ]);
  });

  it("echoes X-Correlation-Id and forbids caching", async () => {
    const res = await preview({ cronExpr: "*/15 * * * *" }).set("X-Correlation-Id", "corr-preview-1");

    expect(res.status).toBe(200);
    expect(res.headers["x-correlation-id"]).toBe("corr-preview-1");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("answers INVALID_CRON_EXPRESSION exactly as create does", async () => {
    for (const [cronExpr, message] of [
      ["0 0 31 2 *", "no future occurrence"],
      ["61 * * * *", "syntax"],
      ["L * * * *", "syntax"],
    ] as const) {
      const error = expectError(await preview({ cronExpr, timezone: "UTC" }), "INVALID_CRON_EXPRESSION");
      expect(error.details).toEqual([{ path: "cronExpr", message }]);

      const created = await testApp.http
        .post("/api/schedules")
        .send({ type: "FILE_READ", payload: { path: "a.csv" }, cronExpr, timezone: "UTC" });
      expect(ErrorEnvelopeSchema.parse(created.body).error.details).toEqual(error.details);
    }
  });

  it("answers VALIDATION_ERROR for a field count other than 5, a bad zone, count and unknown parameters", async () => {
    expect(
      expectError(await preview({ cronExpr: "0 8 * * 1-5 *" }), "VALIDATION_ERROR").details?.[0]?.path,
    ).toBe("cronExpr");
    expect(expectError(await preview({}), "VALIDATION_ERROR").details?.[0]?.path).toBe("cronExpr");
    expect(
      expectError(await preview({ cronExpr: "0 8 * * *", timezone: "Mars/Base" }), "VALIDATION_ERROR")
        .details,
    ).toEqual([{ path: "timezone", message: "must be an IANA timezone name" }]);
    expect(
      expectError(await preview({ cronExpr: "0 8 * * *", count: "11" }), "VALIDATION_ERROR").details?.[0]
        ?.path,
    ).toBe("count");
    expectError(await preview({ cronExpr: "0 8 * * *", tz: "UTC" }), "VALIDATION_ERROR");
  });
});
