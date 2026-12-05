// Test support shipped as `@sta/application/testing`. Pure TypeScript: nothing here imports a
// test runner (contract suites receive `TestApi` as a parameter).
export type { Assertion, AsyncAssertion, TestApi } from "./test-api.js";
export { FakeClock } from "./fake-clock.js";
export { InMemoryLogger } from "./in-memory-logger.js";
export { describeClockContract, type ClockHarness } from "./clock.contract.js";
export { describeLoggerContract, type CapturedLogEntry, type LoggerHarness } from "./logger.contract.js";
export { StubHealthIndicator, type StubMode } from "./stub-health-indicator.js";
export { describeHealthIndicatorContract, type HealthIndicatorHarness } from "./health-indicator.contract.js";
// 002-schedule-api
export { RecordingScheduler, type CurrentDelivery, type SchedulerCall } from "./recording-scheduler.js";
export {
  describeSchedulerProducerContract,
  type SchedulerProducerHarness,
} from "./scheduler-producer.contract.js";
export { StubCronCalculator, type StubCronEntry } from "./stub-cron-calculator.js";
export {
  CRON_FIXTURES,
  describeCronCalculatorContract,
  type CronFixture,
} from "./cron-calculator.contract.js";
export {
  buildRunProps,
  buildSchedule,
  nextTestId,
  SAMPLE_PAYLOADS,
  type BuildScheduleOptions,
} from "./schedule-builders.js";
export {
  describeScheduleRepositoryContract,
  type ScheduleRepositoryFixture,
  type ScheduleRepositoryHarness,
} from "./schedule-repository.contract.js";
export {
  describeScheduleQueriesContract,
  type ScheduleQueriesFixture,
  type ScheduleQueriesHarness,
} from "./schedule-queries.contract.js";
export {
  InMemoryScheduleQueries,
  InMemoryScheduleRepository,
  InMemoryScheduleStore,
} from "./in-memory-schedule-store.js";
export { FakeHasher } from "./fake-hasher.js";
export {
  createScheduleTestKit,
  FixedCorrelationContext,
  TEST_SCHEDULE_DEFAULTS,
  type ScheduleTestKit,
} from "./schedule-test-kit.js";
// 003-scheduler-engine
export { SeededRandom } from "./seeded-random.js";
export { describeRandomContract, type RandomHarness } from "./random.contract.js";
export { Script, ScriptedExecutor, type ExecutorCall, type ScriptStep } from "./scripted-executor.js";
export {
  buildRetryingRun,
  buildRunningRun,
  SAMPLE_RUN_ERROR,
  type ExecutionSeedOptions,
  type SeededExecution,
} from "./execution-builders.js";
export { describeTaskExecutorContract, type TaskExecutorHarness } from "./task-executor.contract.js";
export {
  createExecutionTestKit,
  TEST_EXECUTION_POLICY,
  type ExecutionTestKit,
} from "./execution-test-kit.js";
export {
  describeSchedulerEngineContract,
  type EngineStore,
  type SchedulerEngineHarness,
} from "./scheduler-engine.contract.js";
export {
  describeExecutionQueriesContract,
  type ExecutionQueriesFixture,
  type ExecutionQueriesHarness,
} from "./execution-queries.contract.js";
export { InMemoryExecutionQueries } from "./in-memory-execution-queries.js";
