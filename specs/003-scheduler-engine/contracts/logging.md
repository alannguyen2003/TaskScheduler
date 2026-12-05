# Contract: Log events added by 003

The record schema, redaction and guarantees are unchanged from
[001 logging](../../001-foundation/contracts/logging.md).

- **Execution records** are written inside the attempt's correlation scope. They carry
  `correlationId` (the attempt's) automatically, plus:
  - `originCorrelationId`: the schedule's;
  - `deliveryCorrelationId`: the delivery's;
  - `scheduleId`, `runId`, `attempt`, `engine`.
- **`scheduleId` is `null` when it cannot be known**: on `run.delivery_skipped` with
  `run_not_found`, and on `engine.redelivery_scheduled` (the engine sees only the delivery).
  These records still carry `runId`, `attempt`, `engine` and `event`. Constitution VI is met by
  writing the field explicitly, never by leaving it out.
- **Payloads and results are never logged.** Errors are logged by code and clipped message.
  Stack traces appear only on `run.attempt_failed` for unclassified errors.

| Event | Service | Level | Extra fields | Spec |
|---|---|---|---|---|
| `run.delivery_skipped` | worker | info (warn for `run_not_found`) | `reason` (`run_not_found`, `schedule_not_active`, `run_not_open`, `attempt_mismatch`, `stale_delivery`) | FR-008 |
| `run.overlap_skipped` | worker | info | `nextRunId`, `nextRunAt` | FR-009 |
| `run.retry_postponed` | worker | info | `postponedTo`, `runningRunId` | FR-009 |
| `run.misfire_skipped` | worker | info | `lateByMs`, `nextRunId`, `nextRunAt` | FR-010 |
| `run.attempt_started` | worker | info | `dueAt`, `lagMs`, `timeoutMs`, `type` | FR-011, FR-012 |
| `run.next_materialized` | worker | info | `nextRunId`, `nextRunAt`, `trigger` (`claim`, `overlap`, `misfire`, `repair`) | FR-022 |
| `run.attempt_succeeded` | worker | info | `durationMs` | FR-015 |
| `run.attempt_failed` | worker | warn | `durationMs`, `errorCode`, `retryable`, `err` (unclassified only) | FR-016 |
| `run.attempt_timed_out` | worker | warn | `timeoutMs` | FR-014 |
| `run.retry_scheduled` | worker | info | `nextAttempt`, `nextAttemptAt`, `delayMs` | FR-018 |
| `run.retry_held` | worker | info | `scheduleStatus: paused` | FR-020 |
| `run.failed` | worker | warn | `errorCode`, `attempts` | FR-018 |
| `run.cancelled_after_failure` | worker | info | `errorCode` | FR-020 |
| `run.stalled_recovered` | worker | warn | `startedAt`, `stalledForMs` | FR-025 |
| `run.handling_failed` | worker | warn | `stage` (`load`, `begin`, `finish`), `err`; `scheduleId` when the schedule was loaded, else `null`. Written by `ExecuteRun` before it rejects | R2, FR-036 |
| `run.late_result_discarded` | worker | warn | `outcome` (what the executor reported) | FR-017 |
| `schedule.completed` | worker | info | `finalRunStatus` | FR-015 |
| `schedule.handed_off` / `schedule.handoff_failed` (002) | api, worker | info / warn | unchanged; now also written by the worker | FR-021 |
| `resync.completed` | worker | info | `handedOff`, `repaired`, `durationMs`, `trigger` (`startup`, `periodic`) | FR-029 |
| `resync.failed` | worker | error (warn when one schedule's repair fails and the pass goes on) | `err`, `trigger`; `scheduleId` for a failed repair | FR-036 |
| `stall_recovery.completed` | worker | debug (info when `recovered > 0`) | `recovered`, `durationMs` | FR-025 |
| `stall_recovery.failed` | worker | error (warn when one run's recovery fails and the pass goes on) | `err`; `scheduleId`, `runId`, `attempt` for a failed run | FR-036 |
| `periodic_job.failed` | worker | error | `job` (`resync`, `stall_recovery`), `err`. A safety net: the passes log their own failures and never reject | FR-036 |
| `engine.started` | worker | info | `engine`, `concurrency` | — |
| `engine.redelivery_scheduled` | worker | warn | `scheduleId: null`, `runId`, `attempt`, `engine`, `err` (handler rejected) | R2 |
| `engine.error` | api, worker | warn | `engine`, `err` (connection loss and similar) | FR-036 |
| `engine.stopped` | worker | info | `engine`, `drained` (bool), `abandoned` (count) | FR-030 |

001's `app.shutdown_started` and `app.shutdown_completed` frame the engine stop records.
