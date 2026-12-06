// 003 T037 — the production stand-in executor (FR-031).
import { TaskPayload } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { InMemoryLogger } from "../testing/in-memory-logger.js";
import { SAMPLE_PAYLOADS } from "../testing/schedule-builders.js";
import { StubTaskExecutor } from "./stub-task-executor.js";

describe("StubTaskExecutor", () => {
  it("resolves at once with { stub: true, type, runId, attempt }", async () => {
    const executor = new StubTaskExecutor("FORM_FILL");
    const payload = TaskPayload.of("FORM_FILL", SAMPLE_PAYLOADS.FORM_FILL, { maxImportFiles: 20 });

    const result = await executor.execute(payload, {
      signal: new AbortController().signal,
      runId: "run-7",
      attempt: 2,
      logger: new InMemoryLogger(),
    });

    expect(executor.type).toBe("FORM_FILL");
    expect(result).toEqual({ stub: true, type: "FORM_FILL", runId: "run-7", attempt: 2 });
  });
});
