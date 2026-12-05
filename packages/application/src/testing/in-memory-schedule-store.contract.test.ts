import { describe, expect, it } from "vitest";
import {
  InMemoryScheduleQueries,
  InMemoryScheduleRepository,
  InMemoryScheduleStore,
} from "./in-memory-schedule-store.js";
import { describeScheduleQueriesContract } from "./schedule-queries.contract.js";
import { describeScheduleRepositoryContract } from "./schedule-repository.contract.js";

const t = { describe, it, expect };

describeScheduleRepositoryContract(t, "InMemoryScheduleRepository", {
  make: () => {
    const store = new InMemoryScheduleStore();
    return Promise.resolve({
      repository: new InMemoryScheduleRepository(store),
      forceRunStatus: (runId, status) => Promise.resolve(store.setRunStatus(runId, status)),
      runStatus: (runId) => Promise.resolve(store.runs.get(runId)?.status),
      seed: (execution) => Promise.resolve(store.seedExecution(execution)),
      attempts: (runId) => Promise.resolve(store.attemptsOf(runId)),
    });
  },
});

describeScheduleQueriesContract(t, "InMemoryScheduleQueries", {
  make: () => {
    const store = new InMemoryScheduleStore();
    return Promise.resolve({
      queries: new InMemoryScheduleQueries(store),
      repository: new InMemoryScheduleRepository(store),
      seedRun: (run) => Promise.resolve(store.seedRun(run)),
      seedAttempt: (runId, attempt) => Promise.resolve(store.seedAttempt(runId, attempt)),
      setScheduleStatus: (id, status) => Promise.resolve(store.setScheduleStatus(id, status)),
    });
  },
});
