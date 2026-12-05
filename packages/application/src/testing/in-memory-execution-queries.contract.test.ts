// 003 T077 — InMemoryExecutionQueries passes the shared ExecutionQueries contract.
import { describe, expect, it } from "vitest";
import { describeExecutionQueriesContract } from "./execution-queries.contract.js";
import { InMemoryExecutionQueries } from "./in-memory-execution-queries.js";
import { InMemoryScheduleStore } from "./in-memory-schedule-store.js";

describeExecutionQueriesContract({ describe, it, expect }, "InMemoryExecutionQueries", {
  make: () => {
    const store = new InMemoryScheduleStore();
    return Promise.resolve({
      queries: new InMemoryExecutionQueries(store),
      addSchedule: (schedule) => {
        store.schedules.set(schedule.id, schedule.snapshot());
        return Promise.resolve();
      },
      addRun: (execution) => {
        store.seedExecution(execution);
        return Promise.resolve();
      },
    });
  },
});
