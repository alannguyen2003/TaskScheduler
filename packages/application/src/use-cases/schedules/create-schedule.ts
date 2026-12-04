import type { JsonObject } from "@sta/domain";
import type { ScheduleDeps, ScheduleUseCaseOptions } from "./schedule-deps.js";
import type { ScheduleDraft } from "./schedule-draft.js";
import { ScheduleSubmission, type SubmitResult } from "./submit-schedule.js";

export interface CreateScheduleInput {
  /** From the optional `Idempotency-Key` header (FR-015). */
  readonly idempotencyKey?: string | undefined;
  /** The whole request body, for the fingerprint. */
  readonly rawRequest: JsonObject;
  readonly parseDraft: () => ScheduleDraft;
}

/** `POST /api/schedules`: create a one-off or recurring schedule (US1). */
export class CreateSchedule {
  private readonly submission: ScheduleSubmission;

  constructor(deps: ScheduleDeps, options: ScheduleUseCaseOptions) {
    this.submission = new ScheduleSubmission(deps, options);
  }

  execute(input: CreateScheduleInput): Promise<SubmitResult> {
    return this.submission.submit({ entryPoint: "create", ...input });
  }
}
