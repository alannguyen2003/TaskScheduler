import type { Schedule } from "@sta/domain";
import type { ScheduleSummary } from "../../read-models/schedule-views.js";
import { runLifecycle } from "./lifecycle.js";
import type { ScheduleDeps, ScheduleUseCaseOptions } from "./schedule-deps.js";

/**
 * `PATCH /api/schedules/:id/resume` (US4): `paused` → `active`. Held runs are handed off again; a
 * late one-off run is due now; a late cron run is cancelled (`PAUSED`) and the first occurrence
 * strictly after now is planned instead (FR-032, research R8).
 */
export class ResumeSchedule {
  constructor(
    private readonly deps: ScheduleDeps,
    private readonly options: ScheduleUseCaseOptions,
  ) {}

  execute(input: { readonly id: string }): Promise<ScheduleSummary> {
    return runLifecycle(
      this.deps,
      this.options,
      {
        id: input.id,
        action: "resume",
        decide: (schedule, now) => schedule.resume(now, this.next(schedule, now)),
      },
      ({ change, skipped }) =>
        this.deps.logger.info("schedule.resumed", {
          scheduleId: input.id,
          engine: this.options.engine,
          handedOffRunIds: change.toHandOff.filter((run) => !skipped.has(run.id)).map((run) => run.id),
          cancelledRunIds: change.toWithdraw.filter((run) => !skipped.has(run.id)).map((run) => run.id),
        }),
    );
  }

  /** The next occurrence, needed only if a held cron run's time has passed. */
  private next(schedule: Schedule, now: Date): { at: Date; runId: string } | undefined {
    const { timing } = schedule;
    if (timing.kind !== "cron" || schedule.status !== "paused") return undefined;
    const late = schedule.openRuns.some(
      (run) => run.status === "pending" && (run.nextAttemptAt ?? run.scheduledAt).getTime() <= now.getTime(),
    );
    if (!late) return undefined;
    const at = this.deps.cron.nextAfter(timing.expr, timing.timezone, now);
    return at === null ? undefined : { at, runId: this.deps.ids.next() };
  }
}
