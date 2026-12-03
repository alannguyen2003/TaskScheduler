// T087 — every failure category returns the same envelope (US6, FR-028–FR-030, SC-003, SC-007).
import { Controller, Get } from "@nestjs/common";
import { ErrorEnvelopeSchema, type ErrorEnvelope } from "@sta/contracts";
import type { Response } from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";

/** Test-only route, registered only in this file. */
@Controller("api/__test__")
class ThrowingController {
  @Get("boom")
  boom(): never {
    throw new TypeError("kaboom: internal detail");
  }
}

let testApp: TestApp;
beforeAll(async () => {
  testApp = await createTestApp({ controllers: [ThrowingController], config: { httpBodyLimitKb: 1 } });
});
afterAll(async () => {
  await testApp.close();
});

/** Asserts the envelope shape and that the body's id equals the header's (SC-003). */
function envelopeOf(response: Response): ErrorEnvelope["error"] {
  const parsed = ErrorEnvelopeSchema.safeParse(response.body);
  expect(parsed.success, JSON.stringify(response.body)).toBe(true);
  const error = (response.body as ErrorEnvelope).error;
  expect(error.correlationId).toBe(response.headers["x-correlation-id"]);
  expect(response.headers["content-type"]).toMatch(/application\/json/);
  return error;
}

describe("error envelope (US6)", () => {
  it("unknown route → 404 NOT_FOUND", async () => {
    const response = await testApp.http.get("/nope");

    expect(response.status).toBe(404);
    expect(envelopeOf(response)).toMatchObject({ code: "NOT_FOUND", message: "Route GET /nope not found" });
  });

  it("unsupported method on an existing path → 404 NOT_FOUND", async () => {
    const response = await testApp.http.post("/health");

    expect(response.status).toBe(404);
    expect(envelopeOf(response).code).toBe("NOT_FOUND");
  });

  it("malformed JSON body → 400 VALIDATION_ERROR", async () => {
    const response = await testApp.http.post("/nope").set("Content-Type", "application/json").send("{bad");

    expect(response.status).toBe(400);
    expect(envelopeOf(response)).toMatchObject({
      code: "VALIDATION_ERROR",
      message: "Request body is not valid JSON",
    });
  });

  it("body over HTTP_BODY_LIMIT_KB → 413 PAYLOAD_TOO_LARGE", async () => {
    const response = await testApp.http
      .post("/nope")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ data: "a".repeat(2048) }));

    expect(response.status).toBe(413);
    expect(envelopeOf(response).code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("thrown error → 500 INTERNAL_ERROR, generic body, full error in the log with the request's id", async () => {
    const before = testApp.logs().length;
    const response = await testApp.http.get("/api/__test__/boom");

    expect(response.status).toBe(500);
    const error = envelopeOf(response);
    expect(error).toMatchObject({ code: "INTERNAL_ERROR", message: "An unexpected error occurred" });
    const raw = JSON.stringify(response.body);
    for (const leak of ["stack", "kaboom", "TypeError", "Error:"]) expect(raw).not.toContain(leak);

    const logged = testApp
      .logs()
      .slice(before)
      .find((record) => record.event === "http.unhandled_error");
    expect(logged).toMatchObject({ level: "error", correlationId: error.correlationId });
    expect(String((logged?.err as { stack?: string } | undefined)?.stack)).toContain("kaboom");
  });

  it("the next request after an error succeeds (SC-007)", async () => {
    await testApp.http.get("/api/__test__/boom");
    const response = await testApp.http.get("/health");

    expect(response.status).toBe(200);
  });
});
