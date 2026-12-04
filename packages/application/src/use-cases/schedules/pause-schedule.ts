import type { ScheduleSummary } from "../../read-models/schedule-views.js";
import { runLifecycle } from "./lifecycle.js";
import type { ScheduleDeps, ScheduleUseCaseOptions } from "./schedule-deps.js";

/**
 * `PATCH /api/schedules/:id/pause` (US4): `active` → `paused`. The open runs are held unchanged
 * and withdrawn from the scheduler, best effort (FR-030, FR-031).
 */
export class PauseSchedule {
  constructor(
    private readonly deps: ScheduleDeps,
    private readonly options: ScheduleUseCaseOptions,
  ) {}

  execute(input: { readonly id: string }): Promise<ScheduleSummary> {
    return runLifecycle(
      this.deps,
      this.options,
      { id: input.id, action: "pause", decide: (schedule, now) => schedule.pause(now) },
      ({ change }) =>
        this.deps.logger.info("schedule.paused", {
          scheduleId: input.id,
          engine: this.options.engine,
          heldRunIds: change.toWithdraw.map((run) => run.id),
        }),
    );
  }
}
