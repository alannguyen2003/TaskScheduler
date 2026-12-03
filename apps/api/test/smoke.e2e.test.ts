import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";

describe("e2e harness smoke", () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it("serves requests through the real pipeline, with a correlation id on the response", async () => {
    const response = await testApp.http.get("/nope");

    expect(response.headers["x-correlation-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("echoes a caller-supplied correlation id", async () => {
    const response = await testApp.http.get("/nope").set("X-Correlation-Id", "smoke-1");

    expect(response.headers["x-correlation-id"]).toBe("smoke-1");
  });
});
