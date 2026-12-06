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

  // 002 T070 — FR-039: the 8 schedule operations, their statuses and components.
  it("documents the 8 schedule operations under the schedules tag", () => {
    const operations = [
      ["/api/schedules", "post"],
      ["/api/schedules", "get"],
      ["/api/schedules/push", "post"],
      ["/api/schedules/{id}", "get"],
      ["/api/schedules/{id}/runs", "get"],
      ["/api/schedules/{id}/pause", "patch"],
      ["/api/schedules/{id}/resume", "patch"],
      ["/api/schedules/{id}/cancel", "patch"],
    ] as const;
    const tagged = Object.values(document.paths).flatMap((item) =>
      Object.values(item).filter(
        (op): op is { tags?: string[] } => typeof op === "object" && op !== null && "responses" in op,
      ),
    );

    for (const [path, method] of operations) {
      const operation = (document.paths[path] as Record<string, { tags?: string[] }> | undefined)?.[method];
      expect(operation?.tags, `${method.toUpperCase()} ${path}`).toContain("schedules");
    }
    // + GET /api/cron-preview (005), also under the schedules tag.
    expect(tagged.filter((op) => op.tags?.includes("schedules"))).toHaveLength(9);
  });

  it("lists every success and error status of the schedule operations", () => {
    const statuses = (path: string, method: string) =>
      Object.keys(
        (document.paths[path] as Record<string, { responses?: object }> | undefined)?.[method]?.responses ??
          {},
      ).sort();

    expect(statuses("/api/schedules", "post")).toEqual(["200", "201", "400", "409", "413"]);
    expect(statuses("/api/schedules/push", "post")).toEqual(["200", "202", "400", "409", "413"]);
    expect(statuses("/api/schedules", "get")).toEqual(["200", "400"]);
    expect(statuses("/api/schedules/{id}", "get")).toEqual(["200", "400", "404"]);
    expect(statuses("/api/schedules/{id}/runs", "get")).toEqual(["200", "400", "404"]);
    for (const action of ["pause", "resume", "cancel"]) {
      expect(statuses(`/api/schedules/{id}/${action}`, "patch")).toEqual(["200", "400", "404", "409"]);
    }
  });

  it("publishes the schedule request and response components, with every error code", () => {
    expect(Object.keys(document.components?.schemas ?? {})).toEqual(
      expect.arrayContaining([
        "CreateScheduleRequest",
        "PushScheduleRequest",
        "ScheduleSummary",
        "ScheduleDetail",
        "RunView",
        "ScheduleSummaryPage",
        "RunViewPage",
      ]),
    );
    const envelope = JSON.stringify(document.components?.schemas?.ErrorEnvelope);
    for (const code of [
      "UNSUPPORTED_TASK_TYPE",
      "INVALID_CRON_EXPRESSION",
      "SCHEDULE_IN_PAST",
      "SCHEDULE_NOT_FOUND",
      "INVALID_STATE_TRANSITION",
      "IDEMPOTENCY_KEY_CONFLICT",
    ]) {
      expect(envelope).toContain(code);
    }
  });

  // 004 T082 — FR-036: POST /api/files, multipart, with its statuses and components.
  it("documents POST /api/files as multipart with 201, 400, 413 and 415", () => {
    const operation = document.paths["/api/files"]?.post;
    expect(operation?.tags).toContain("files");
    expect(Object.keys(operation?.responses ?? {}).sort()).toEqual(["201", "400", "413", "415"]);

    const body = operation?.requestBody as
      { content?: Record<string, { schema?: { $ref?: string } }> } | undefined;
    expect(body?.content?.["multipart/form-data"]?.schema?.$ref).toBe(
      "#/components/schemas/UploadFilesRequest",
    );
    const created = operation?.responses["201"] as
      { content?: Record<string, { schema?: { $ref?: string } }> } | undefined;
    expect(created?.content?.["application/json"]?.schema?.$ref).toBe(
      "#/components/schemas/UploadFilesResponse",
    );

    const schemas = document.components?.schemas ?? {};
    expect(JSON.stringify(schemas.UploadFilesRequest)).toContain('"format":"binary"');
    expect(JSON.stringify(schemas.UploadFilesResponse)).toContain("fileRef");
    expect(JSON.stringify(schemas.ErrorEnvelope)).toContain("UNSUPPORTED_FILE_TYPE");
  });

  // 004 T089 — FR-036, research R15: per-type results and the run error catalogue.
  it("publishes the four result schemas and RunErrorCode, and points the run's result at them by type", () => {
    const schemas = document.components?.schemas ?? {};
    expect(Object.keys(schemas)).toEqual(
      expect.arrayContaining([
        "FileReadResult",
        "FileImportResult",
        "FormFillResult",
        "EmailResult",
        "RunErrorCode",
      ]),
    );
    expect(JSON.stringify(schemas.FileImportResult)).toContain("rowsImported");
    expect(JSON.stringify(schemas.EmailResult)).toContain("messageId");

    const runView = schemas.RunView as { properties?: Record<string, { description?: string }> };
    const description = runView.properties?.result?.description ?? "";
    for (const pair of [
      "FILE_READ → FileReadResult",
      "FILE_IMPORT → FileImportResult",
      "FORM_FILL → FormFillResult",
      "EMAIL → EmailResult",
    ]) {
      expect(description).toContain(pair);
    }
    // The served shape is unchanged: result stays free-form JSON.
    expect(runView.properties?.result).not.toHaveProperty("$ref");
    expect(JSON.stringify(schemas.RunViewPage)).toContain("FILE_IMPORT → FileImportResult");
  });

  it("documents every RunErrorCode with whether it is retried in the runs response", () => {
    const runs = (document.paths["/api/schedules/{id}/runs"]?.get?.responses ?? {})["200"] as
      { description?: string } | undefined;
    const description = runs?.description ?? "";
    const [permanent = "", retryable = ""] =
      description
        .split("Permanent (the run fails at once): ")[1]
        ?.split("Retryable (a new attempt while attempts remain): ") ?? [];

    for (const code of [
      "FILE_NOT_FOUND",
      "FILE_ACCESS_DENIED",
      "FILE_TOO_LARGE",
      "PARSE_ERROR",
      "MAIL_REJECTED",
    ]) {
      expect(permanent, code).toContain(code);
    }
    for (const code of ["MAIL_SEND_FAILED", "EXECUTOR_ERROR", "TASK_TIMEOUT", "RUN_STALLED"]) {
      expect(retryable, code).toContain(code);
    }
    expect(permanent).not.toContain("TASK_TIMEOUT");
  });

  // 005 T042 — GET /api/cron-preview with its query, 200 and 400, and the response component.
  it("documents GET /api/cron-preview under the schedules tag", () => {
    const operation = document.paths["/api/cron-preview"]?.get;
    expect(operation?.tags).toContain("schedules");
    expect(Object.keys(operation?.responses ?? {}).sort()).toEqual(["200", "400"]);
    expect((operation?.parameters ?? []).map((p) => ("name" in p ? p.name : undefined)).sort()).toEqual([
      "count",
      "cronExpr",
      "timezone",
    ]);
    const ok = operation?.responses["200"] as
      { content?: Record<string, { schema?: { $ref?: string } }> } | undefined;
    expect(ok?.content?.["application/json"]?.schema?.$ref).toBe("#/components/schemas/CronPreviewResponse");
    expect(JSON.stringify(operation?.responses["400"])).toContain("INVALID_CRON_EXPRESSION");
    expect(JSON.stringify(document.components?.schemas?.CronPreviewResponse)).toContain("occurrences");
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
