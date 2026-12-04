import type { JsonObject } from "@sta/domain";
import type { ScheduleDeps, ScheduleUseCaseOptions } from "./schedule-deps.js";
import type { ScheduleDraft } from "./schedule-draft.js";
import { ScheduleSubmission, type SubmitResult } from "./submit-schedule.js";

export interface PushScheduleInput {
  /** Required on push (FR-015). */
  readonly idempotencyKey: string;
  /** The pushing system's name; recorded on the schedule and part of the fingerprint. */
  readonly source: string;
  /** The push body without `idempotencyKey` (research R3). */
  readonly rawRequest: JsonObject;
  readonly parseDraft: () => ScheduleDraft;
}

/**
 * `POST /api/schedules/push`: an external system pushes a task idempotently (US2). A repeat with
 * the same content is a replay; a different request with the same key is a conflict.
 */
export class PushSchedule {
  private readonly submission: ScheduleSubmission;

  constructor(deps: ScheduleDeps, options: ScheduleUseCaseOptions) {
    this.submission = new ScheduleSubmission(deps, options);
  }

  execute(input: PushScheduleInput): Promise<SubmitResult> {
    return this.submission.submit({ entryPoint: "push", ...input });
  }
}
