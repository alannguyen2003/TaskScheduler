import { TaskError, TaskPayload, type JsonObject } from "@sta/domain";
import { describe, expect, it } from "vitest";
import type { ExecutionContext } from "../ports/task-executor.js";
import { FakeClock } from "../testing/fake-clock.js";
import { InMemoryLogger } from "../testing/in-memory-logger.js";
import { FormFillExecutor } from "./form-fill-executor.js";

// 004 T043: FORM_FILL (US2, FR-025–FR-028, research R10).

const MARKER = "S3CRET-FORM-VALUE";

const invoiceTemplate = {
  fields: [
    { key: "name", type: "string", required: true },
    { key: "amount", type: "number", required: true },
    { key: "currency", type: "string", required: false, default: "VND" },
  ],
  output: { customer: "{{name}}", invoice: { total: "{{amount}}", currency: "{{currency}}" } },
};

/** A stored payload; `TaskPayload.of` does not check data against the template (contracts does). */
function payload(data: JsonObject, template: JsonObject = invoiceTemplate): TaskPayload {
  return TaskPayload.of("FORM_FILL", { template, data }, { maxImportFiles: 20 });
}

function setup() {
  const logger = new InMemoryLogger();
  const ctx: ExecutionContext = {
    signal: new AbortController().signal,
    runId: "0193a3f2-0000-7000-8000-000000000002",
    attempt: 1,
    logger,
  };
  return { executor: new FormFillExecutor(new FakeClock()), logger, ctx };
}

async function failureOf(promise: Promise<unknown>): Promise<TaskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(TaskError);
    return error as TaskError;
  }
  throw new Error("expected the execution to fail");
}

describe("FormFillExecutor", () => {
  it("is the FORM_FILL executor", () => {
    expect(setup().executor.type).toBe("FORM_FILL");
  });

  it("returns { output } for data that fits, with the default applied", async () => {
    const { executor, ctx } = setup();

    const result = await executor.execute(payload({ name: "Nguyen Van A", amount: 150000 }), ctx);

    expect(result).toEqual({
      output: { customer: "Nguyen Van A", invoice: { total: 150000, currency: "VND" } },
    });
  });

  it("missing data → TEMPLATE_FIELD_MISSING, permanent, naming the keys", async () => {
    const { executor, ctx } = setup();

    const error = await failureOf(executor.execute(payload({}), ctx));

    expect({ code: error.code, retryable: error.retryable, message: error.message }).toEqual({
      code: "TEMPLATE_FIELD_MISSING",
      retryable: false,
      message: "Missing fields: name, amount",
    });
  });

  it("invalid data → TEMPLATE_FIELD_INVALID, permanent", async () => {
    const { executor, ctx } = setup();

    const error = await failureOf(executor.execute(payload({ name: "A", amount: "lots" }), ctx));

    expect({ code: error.code, retryable: error.retryable, message: error.message }).toEqual({
      code: "TEMPLATE_FIELD_INVALID",
      retryable: false,
      message: "Invalid fields: amount",
    });
  });

  it("missing and invalid together → TEMPLATE_FIELD_MISSING naming both lists", async () => {
    const { executor, ctx } = setup();

    const error = await failureOf(executor.execute(payload({ amount: "lots" }), ctx));

    expect(error.code).toBe("TEMPLATE_FIELD_MISSING");
    expect(error.message).toBe("Missing fields: name; invalid fields: amount");
  });

  it("SC-007: messages and logs name keys, never values", async () => {
    const { executor, ctx, logger } = setup();
    const invalid = payload({ name: 42, amount: `${MARKER}-amount`, currency: MARKER });
    const filled = payload({ name: MARKER, amount: 1 });

    const error = await failureOf(executor.execute(invalid, ctx));
    const result = await executor.execute(filled, ctx);

    expect(error.message).toBe("Invalid fields: name, amount");
    expect(JSON.stringify(result)).toContain(MARKER);
    expect(JSON.stringify(logger.entries)).not.toContain(MARKER);
  });

  it("logs one task.completed record with fieldCount", async () => {
    const { executor, ctx, logger } = setup();

    await executor.execute(payload({ name: "A", amount: 1 }), ctx);

    expect(logger.entries.map((entry) => entry.event)).toEqual(["task.completed"]);
    expect(logger.entries[0]?.fields).toMatchObject({ type: "FORM_FILL", durationMs: 0, fieldCount: 3 });
  });

  it("logs one task.failed record with the code", async () => {
    const { executor, ctx, logger } = setup();

    await failureOf(executor.execute(payload({}), ctx));

    expect(logger.entries.map((entry) => entry.event)).toEqual(["task.failed"]);
    expect(logger.entries[0]?.fields).toMatchObject({
      type: "FORM_FILL",
      errorCode: "TEMPLATE_FIELD_MISSING",
      retryable: false,
    });
  });

  it("settles at once with the reason when its signal has already aborted", async () => {
    const { executor, ctx } = setup();
    const controller = new AbortController();
    const reason = new Error("deadline");
    controller.abort(reason);

    await expect(
      executor.execute(payload({ name: "A", amount: 1 }), { ...ctx, signal: controller.signal }),
    ).rejects.toBe(reason);
  });
});
