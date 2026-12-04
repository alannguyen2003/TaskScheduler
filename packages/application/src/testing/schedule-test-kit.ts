import type { CorrelationContext } from "../ports/correlation-context.js";
import type { ScheduleDefaults } from "../use-cases/schedules/schedule-defaults.js";
import type { ScheduleDeps, ScheduleUseCaseOptions } from "../use-cases/schedules/schedule-deps.js";
import { FakeClock } from "./fake-clock.js";
import { FakeHasher } from "./fake-hasher.js";
import { InMemoryLogger } from "./in-memory-logger.js";
import {
  InMemoryScheduleQueries,
  InMemoryScheduleRepository,
  InMemoryScheduleStore,
} from "./in-memory-schedule-store.js";
import { RecordingScheduler } from "./recording-scheduler.js";
import { nextTestId } from "./schedule-builders.js";
import { StubCronCalculator } from "./stub-cron-calculator.js";

export const TEST_SCHEDULE_DEFAULTS: ScheduleDefaults = Object.freeze({
  timezone: "Asia/Ho_Chi_Minh",
  maxAttempts: 3,
  timeoutMsByType: Object.freeze({ FILE_READ: 10_000, FILE_IMPORT: 60_000, FORM_FILL: 5000, EMAIL: 15_000 }),
  maxImportFiles: 20,
});

/** A correlation context whose current id the test sets directly. */
export class FixedCorrelationContext implements CorrelationContext {
  constructor(public id: string | undefined = "corr-test") {}

  run<T>(id: string, fn: () => T): T {
    const previous = this.id;
    this.id = id;
    try {
      return fn();
    } finally {
      this.id = previous;
    }
  }

  currentId(): string | undefined {
    return this.id;
  }
}

/** Every port of the schedule use cases, as in-memory doubles sharing one store. */
export function createScheduleTestKit(options: { now?: string; defaults?: ScheduleDefaults } = {}) {
  const store = new InMemoryScheduleStore();
  const repository = new InMemoryScheduleRepository(store);
  const queries = new InMemoryScheduleQueries(store);
  const scheduler = new RecordingScheduler();
  const cron = new StubCronCalculator();
  const clock = new FakeClock(options.now ?? "2026-12-04T10:00:00.000Z");
  const logger = new InMemoryLogger();
  const correlation = new FixedCorrelationContext();
  const deps: ScheduleDeps = {
    repository,
    queries,
    scheduler,
    cron,
    hasher: new FakeHasher(),
    clock,
    ids: { next: nextTestId },
    logger,
    correlation,
  };
  const useCaseOptions: ScheduleUseCaseOptions = {
    defaults: options.defaults ?? TEST_SCHEDULE_DEFAULTS,
    engine: "db",
  };
  return {
    deps,
    options: useCaseOptions,
    store,
    repository,
    queries,
    scheduler,
    cron,
    clock,
    logger,
    correlation,
  };
}

export type ScheduleTestKit = ReturnType<typeof createScheduleTestKit>;
