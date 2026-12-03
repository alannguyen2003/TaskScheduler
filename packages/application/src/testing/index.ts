// Test support shipped as `@sta/application/testing`. Pure TypeScript: nothing here imports a
// test runner (contract suites receive `TestApi` as a parameter).
export type { Assertion, AsyncAssertion, TestApi } from "./test-api.js";
export { FakeClock } from "./fake-clock.js";
export { InMemoryLogger } from "./in-memory-logger.js";
export { describeClockContract, type ClockHarness } from "./clock.contract.js";
export { describeLoggerContract, type CapturedLogEntry, type LoggerHarness } from "./logger.contract.js";
export { StubHealthIndicator, type StubMode } from "./stub-health-indicator.js";
export { describeHealthIndicatorContract, type HealthIndicatorHarness } from "./health-indicator.contract.js";
