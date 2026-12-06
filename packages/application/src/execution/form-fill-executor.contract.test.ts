import { TaskPayload, type JsonObject } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.js";
import { describeTaskExecutorContract } from "../testing/task-executor.contract.js";
import { FormFillExecutor } from "./form-fill-executor.js";

// 004 T043: FormFillExecutor meets the 003 executor obligations. It is synchronous, so it has no
// slow variant; the unit test checks that an aborted signal settles at once.

const template = {
  fields: [{ key: "name", type: "string", required: true }],
  output: { hello: "{{name}}" },
};
const payload = (data: JsonObject) => TaskPayload.of("FORM_FILL", { template, data }, { maxImportFiles: 20 });

/** Fills a fixed payload of its own, as a failing variant must fail on any valid payload. */
class FixedPayloadExecutor extends FormFillExecutor {
  constructor(private readonly fixed: TaskPayload) {
    super(new FakeClock());
  }

  override execute(_payload: TaskPayload, ctx: Parameters<FormFillExecutor["execute"]>[1]) {
    return super.execute(this.fixed, ctx);
  }
}

describeTaskExecutorContract({ describe, it, expect }, "FormFillExecutor", {
  make: () => new FormFillExecutor(new FakeClock()),
  payload: () => payload({ name: "A" }),
  // Permanent: data missing a required field. Retryable: a malformed stored payload, which the
  // typed view refuses with a TypeError, reported as EXECUTOR_ERROR (research R2).
  makeFailing: (kind) =>
    new FixedPayloadExecutor(
      kind === "permanent"
        ? payload({})
        : Object.freeze({ type: "FORM_FILL", value: { template: { fields: [] }, data: {} } }),
    ),
});
