// T046 — FR-020: /health and /ready are documented, with the error envelope for 503.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../../test/support/create-test-app.js";
import { createOpenApiDocument } from "./openapi.js";

describe("OpenAPI document", () => {
  let testApp: TestApp;
  let document: ReturnType<typeof createOpenApiDocument>;

  beforeAll(async () => {
    testApp = await createTestApp();
    document = createOpenApiDocument(testApp.app);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it("documents GET /health and GET /ready at the root", () => {
    expect(document.paths["/health"]?.get).toBeDefined();
    expect(document.paths["/ready"]?.get).toBeDefined();
  });

  it("publishes the contract schemas as components", () => {
    expect(Object.keys(document.components?.schemas ?? {})).toEqual(
      expect.arrayContaining(["LivenessResponse", "ReadinessResponse", "ErrorEnvelope"]),
    );
  });

  it("references the schemas from the responses, including ErrorEnvelope for 503", () => {
    const ready = document.paths["/ready"]?.get?.responses;
    const schemaRef = (status: string) =>
      (ready?.[status] as { content?: Record<string, { schema?: { $ref?: string } }> } | undefined)
        ?.content?.["application/json"]?.schema?.$ref;

    expect(schemaRef("200")).toBe("#/components/schemas/ReadinessResponse");
    expect(schemaRef("503")).toBe("#/components/schemas/ErrorEnvelope");
  });
});
