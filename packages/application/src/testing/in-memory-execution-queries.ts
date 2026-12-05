import { isOpenRunStatus } from "@sta/domain";
import type { ExecutionQueries, HandOffCandidate, StalledCandidate } from "../ports/execution-queries.js";
import type { InMemoryScheduleStore } from "./in-memory-schedule-store.js";

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `ExecutionQueries` over an `InMemoryScheduleStore`, with the same rules as the SQL (003). */
export class InMemoryExecutionQueries implements ExecutionQueries {
  constructor(readonly store: InMemoryScheduleStore) {}

  findDueForHandOff(until: Date, afterRunId: string | null, limit: number): Promise<HandOffCandidate[]> {
    const candidates = [...this.store.runs.values()]
      .filter((run) => isOpenRunStatus(run.status) && run.nextAttemptAt !== null)
      .filter((run) => (run.nextAttemptAt?.getTime() ?? Infinity) <= until.getTime())
      .filter((run) => afterRunId === null || run.id > afterRunId)
      .flatMap((run): HandOffCandidate[] => {
        const schedule = this.store.schedules.get(run.scheduleId);
        if (schedule?.status !== "active" || !run.nextAttemptAt) return [];
        return [
          {
            scheduleId: run.scheduleId,
            runId: run.id,
            attempt: run.attemptCount + 1,
            dueAt: run.nextAttemptAt,
            originCorrelationId: schedule.originCorrelationId,
          },
        ];
      })
      .sort((a, b) => byId(a.runId, b.runId));
    return Promise.resolve(candidates.slice(0, limit));
  }

  findStalled(now: Date, graceMs: number, limit: number): Promise<StalledCandidate[]> {
    const stalled = [...this.store.runs.values()]
      .filter((run) => run.status === "running")
      .flatMap((run): StalledCandidate[] => {
        const schedule = this.store.schedules.get(run.scheduleId);
        const current = this.store.attemptsOf(run.id).find((a) => a.attemptNo === run.attemptCount);
        if (!schedule || current?.outcome !== "running") return [];
        const threshold = now.getTime() - (schedule.settings.timeoutMs + graceMs);
        return current.startedAt.getTime() < threshold
          ? [{ scheduleId: run.scheduleId, attempt: current }]
          : [];
      })
      .sort((a, b) => byId(a.attempt.runId, b.attempt.runId));
    return Promise.resolve(stalled.slice(0, limit));
  }

  findActiveCronWithoutPending(limit: number): Promise<string[]> {
    const ids = [...this.store.schedules.values()]
      .filter((schedule) => schedule.status === "active" && schedule.timing.kind === "cron")
      .filter((schedule) => !this.store.runsOf(schedule.id).some((run) => run.status === "pending"))
      .map((schedule) => schedule.id)
      .sort(byId);
    return Promise.resolve(ids.slice(0, limit));
  }
}
