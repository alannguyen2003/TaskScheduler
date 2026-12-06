import {
  checkFormData,
  fillTemplate,
  formFillView,
  TaskErrors,
  type JsonValue,
  type TaskPayload,
} from "@sta/domain";
import type { Clock } from "../ports/clock.js";
import type { ExecutionContext, TaskExecutor } from "../ports/task-executor.js";
import { runTask } from "./run-task.js";

/**
 * FORM_FILL (US2, FR-025–FR-028, research R10): fills the template's output with the data and
 * returns `{ output }`. Data that no longer fits its template is a permanent
 * `TEMPLATE_FIELD_MISSING` or `TEMPLATE_FIELD_INVALID` naming field keys only. It has no ports:
 * the rules are pure domain functions.
 */
export class FormFillExecutor implements TaskExecutor {
  readonly type = "FORM_FILL" as const;

  constructor(private readonly clock: Clock) {}

  execute(payload: TaskPayload, ctx: ExecutionContext): Promise<JsonValue> {
    return runTask(this.type, ctx, this.clock, () => {
      // The work is synchronous, so an attempt that has already timed out ends here.
      ctx.signal.throwIfAborted();
      const { template, data } = formFillView(payload);
      const { missing, invalid } = checkFormData(template, data);
      if (missing.length > 0 || invalid.length > 0) throw TaskErrors.templateFields(missing, invalid);
      return Promise.resolve({
        result: { output: fillTemplate(template, data) },
        fields: { fieldCount: template.fields.length },
      });
    });
  }
}
