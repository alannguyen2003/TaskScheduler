import type { ScheduleSummary } from "../../read-models/schedule-views.js";
import { runLifecycle } from "./lifecycle.js";
import type { ScheduleDeps, ScheduleUseCaseOptions } from "./schedule-deps.js";

/**
 * `PATCH /api/schedules/:id/cancel` (US4): `active`/`paused` → `cancelled`. Pending and retrying
 * runs are cancelled (`USER_CANCELLED`) and withdrawn; an executing run is left to finish (FR-033).
 */
export class CancelSchedule {
  constructor(
    private readonly deps: ScheduleDeps,
    private readonly options: ScheduleUseCaseOptions,
  ) {}

  execute(input: { readonly id: string }): Promise<ScheduleSummary> {
    return runLifecycle(
      this.deps,
      this.options,
      { id: input.id, action: "cancel", decide: (schedule, now) => schedule.cancel(now) },
      ({ change, skipped }) =>
        this.deps.logger.info("schedule.cancelled", {
          scheduleId: input.id,
          engine: this.options.engine,
          cancelledRunIds: change.updatedRuns.filter((run) => !skipped.has(run.id)).map((run) => run.id),
          skippedRunIds: [...skipped],
        }),
    );
  }
}
