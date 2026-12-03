// T045 — US2: liveness and readiness through the real HTTP pipeline.
import { HEALTH_INDICATORS } from "@sta/application";
import { StubHealthIndicator } from "@sta/application/testing";
import { ErrorEnvelopeSchema, ReadinessResponseSchema } from "@sta/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { REDIS_CLIENT } from "../src/composition/health.module.js";
import { createTestApp, type TestApp } from "./support/create-test-app.js";

let testApp: TestApp | undefined;

afterEach(async () => {
  await testApp?.close();
  testApp = undefined;
});

async function appWith(
  database: StubHealthIndicator["mode"],
  engine: StubHealthIndicator["mode"],
  schedulerEngine: "bullmq" | "db" = "db",
) {
  testApp = await createTestApp({
    config: {
      schedulerEngine,
      redisUrl: schedulerEngine === "bullmq" ? "redis://127.0.0.1:1" : undefined,
      readinessCheckTimeoutMs: 300,
    },
    overrides: [
      {
        provide: HEALTH_INDICATORS,
        useValue: [new StubHealthIndicator("database", database), new StubHealthIndicator("engine", engine)],
      },
    ],
  });
  return testApp;
}

describe("GET /health (liveness)", () => {
  it("answers 200 { status: 'ok' } with no-store, in under 1 s, even when every dependency is down", async () => {
    const { http } = await appWith("down", "hang");

    const started = performance.now();
    const response = await http.get("/health");

    expect(performance.now() - started).toBeLessThan(1000);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(response.headers["cache-control"]).toBe("no-store");
  });
});

describe("GET /ready (readiness)", () => {
  it("answers 200 with every check ok and the configured engine", async () => {
    const { http } = await appWith("up", "up", "bullmq");

    const response = await http.get("/ready");

    expect(response.status).toBe(200);
    expect(ReadinessResponseSchema.parse(response.body)).toEqual({
      status: "ready",
      checks: { database: "ok", engine: { name: "bullmq", status: "ok" } },
    });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("answers 503 SERVICE_UNAVAILABLE naming only the database when the database is down", async () => {
    const { http } = await appWith("down", "up");

    const response = await http.get("/ready").set("X-Correlation-Id", "ready-db-down");

    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(ErrorEnvelopeSchema.parse(response.body)).toEqual({
      error: {
        code: "SERVICE_UNAVAILABLE",
        message: "Service is not ready",
        details: [{ path: "checks.database", message: "down" }],
        correlationId: "ready-db-down",
      },
    });
  });

  it("names the engine in the detail when the engine's backing store is down", async () => {
    const { http } = await appWith("up", "down", "bullmq");

    const response = await http.get("/ready");

    expect(response.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(response.body).error.details).toEqual([
      { path: "checks.engine", message: "down (engine: bullmq)" },
    ]);
  });

  it("reports a hanging check as down after the timeout instead of hanging", async () => {
    const { http } = await appWith("up", "hang");

    const response = await http.get("/ready");

    expect(response.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(response.body).error.details).toEqual([
      { path: "checks.engine", message: "down (engine: db)" },
    ]);
  });

  it("with SCHEDULER_ENGINE=db reports engine 'db' and creates no Redis client", async () => {
    const { http, app } = await appWith("up", "up", "db");

    const response = await http.get("/ready");

    expect(ReadinessResponseSchema.parse(response.body).checks.engine).toEqual({ name: "db", status: "ok" });
    expect(() => void app.get(REDIS_CLIENT)).toThrow();
  });

  it("is not served under the /api prefix (both endpoints live at the root)", async () => {
    const { http } = await appWith("up", "up");

    const response = await http.get("/api/health");

    expect(response.status).not.toBe(200);
    expect(ErrorEnvelopeSchema.safeParse(response.body).success).toBe(true);
  });
});

describe("real dependencies down at boot (spec edge case; analysis M3)", () => {
  it("boots, keeps liveness green and reports both checks down within 3 s", async () => {
    testApp = await createTestApp({
      config: {
        schedulerEngine: "bullmq",
        databaseUrl: "postgresql://x:y@127.0.0.1:1/db",
        redisUrl: "redis://127.0.0.1:1",
      },
    });

    const liveStart = performance.now();
    const live = await testApp.http.get("/health");
    expect(live.status).toBe(200);
    expect(performance.now() - liveStart).toBeLessThan(1000);

    const readyStart = performance.now();
    const ready = await testApp.http.get("/ready");
    expect(performance.now() - readyStart).toBeLessThan(3000);
    expect(ready.status).toBe(503);
    expect(ErrorEnvelopeSchema.parse(ready.body).error.details).toEqual([
      { path: "checks.database", message: "down" },
      { path: "checks.engine", message: "down (engine: bullmq)" },
    ]);
  });
});
