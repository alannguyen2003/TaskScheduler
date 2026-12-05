import type { ExecutionPolicy } from "@sta/domain";
import type { ExecutionDeps, ExecutionOptions } from "../use-cases/execution/execution-deps.js";
import { FakeClock } from "./fake-clock.js";
import { InMemoryExecutionQueries } from "./in-memory-execution-queries.js";
import { InMemoryLogger } from "./in-memory-logger.js";
import { InMemoryScheduleRepository, InMemoryScheduleStore } from "./in-memory-schedule-store.js";
import { RecordingScheduler } from "./recording-scheduler.js";
import { buildSchedule, nextTestId, type BuildScheduleOptions } from "./schedule-builders.js";
import { FixedCorrelationContext } from "./schedule-test-kit.js";
import { ScriptedExecutor } from "./scripted-executor.js";
import { SeededRandom } from "./seeded-random.js";
import { StubCronCalculator } from "./stub-cron-calculator.js";

export const TEST_EXECUTION_POLICY: ExecutionPolicy = Object.freeze({
  misfirePolicy: "fire_once",
  misfireThresholdMs: 60_000,
  retryBaseDelayMs: 2000,
  retryMaxDelayMs: 60_000,
});

/** Every port of the execution use cases, as in-memory doubles sharing one store (003). */
export function createExecutionTestKit(options: { now?: string; policy?: ExecutionPolicy } = {}) {
  const store = new InMemoryScheduleStore();
  const repository = new InMemoryScheduleRepository(store);
  const queries = new InMemoryExecutionQueries(store);
  const scheduler = new RecordingScheduler();
  const executor = new ScriptedExecutor();
  const cron = new StubCronCalculator();
  const clock = new FakeClock(options.now ?? "2026-12-04T10:00:00.000Z");
  const random = new SeededRandom(7);
  const logger = new InMemoryLogger();
  const correlation = new FixedCorrelationContext(undefined);
  const deps: ExecutionDeps = {
    repository,
    scheduler,
    executors: executor.asRegistry(),
    cron,
    clock,
    ids: { next: nextTestId },
    random,
    logger,
    correlation,
  };
  const executionOptions: ExecutionOptions = {
    policy: options.policy ?? TEST_EXECUTION_POLICY,
    engine: "db",
  };

  /** Inserts a schedule with its first run, as the api would; due one hour after the kit's start. */
  async function seedSchedule(build: BuildScheduleOptions = {}) {
    const built = buildSchedule({ now: clock.now(), ...build });
    await repository.insert(built.schedule, built.run);
    return { scheduleId: built.schedule.id, runId: built.run.id, dueAt: built.run.scheduledAt };
  }

  return {
    deps,
    options: executionOptions,
    store,
    repository,
    queries,
    scheduler,
    executor,
    cron,
    clock,
    random,
    logger,
    correlation,
    seedSchedule,
  };
}

export type ExecutionTestKit = ReturnType<typeof createExecutionTestKit>;
