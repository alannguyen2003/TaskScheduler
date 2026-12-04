# Contract: Log events added by 002

The record schema, redaction and guarantees are unchanged from
[001 logging](../../001-foundation/contracts/logging.md). Every record below is written
inside a request, so it carries `correlationId` automatically.

**Payloads are never logged.** They can contain email addresses and form data. Only ids,
types, statuses and counts are logged.

| Event | Service | Level | Extra fields | Spec |
|---|---|---|---|---|
| `schedule.created` | api | info | `scheduleId`, `runId`, `attempt`, `engine`, `type`, `timingKind` (`once`\|`cron`), `entryPoint` (`create`\|`push`), `source?`, `firstDueAt` | FR-038 |
| `schedule.replayed` | api | info | `scheduleId`, `engine`, `entryPoint`, `status` | FR-019 |
| `schedule.idempotency_conflict` | api | warn | `scheduleId` (existing), `engine`, `entryPoint` | FR-020 |
| `schedule.handed_off` | api | info | `scheduleId`, `runId`, `attempt`, `engine`, `dueAt` | FR-006 |
| `schedule.handoff_failed` | api | warn | `scheduleId`, `runId`, `attempt`, `engine`, `dueAt`, `err` | FR-006, SC-007 |
| `schedule.withdraw_failed` | api | warn | `scheduleId`, `runId`, `attempt`, `engine`, `err` | FR-030, FR-033 |
| `schedule.paused` | api | info | `scheduleId`, `engine`, `heldRunIds` | FR-030 |
| `schedule.resumed` | api | info | `scheduleId`, `engine`, `handedOffRunIds`, `cancelledRunIds` | FR-032 |
| `schedule.cancelled` | api | info | `scheduleId`, `engine`, `cancelledRunIds`, `skippedRunIds` | FR-033 |
| `schedule.state_transition_refused` | api | info | `scheduleId`, `engine`, `from`, `action` | FR-034 |
| `schedule.concurrent_modification_retried` | api | debug | `scheduleId`, `engine`, `action` | FR-036 |
| `scheduler.run_scheduled` | api | debug | `runId`, `attempt`, `engine`, `dueAt` (from `LogOnlyScheduler`) | — |
| `scheduler.run_unscheduled` | api | debug | `runId`, `attempt: null` (every attempt is withdrawn, scheduler-port P2), `engine` (from `LogOnlyScheduler`) | — |

Every record that names one run carries `runId`, `attempt` and `engine` (Constitution VI):
- `attempt` is the attempt being handed off or withdrawn: the run's `attemptCount + 1`, which
  is 1 in 002. `scheduler.run_unscheduled` logs `null`, because `unscheduleRun` withdraws every
  attempt of the run.
- `engine` is the configured `SCHEDULER_ENGINE` (`bullmq` | `db`), even while
  `LogOnlyScheduler` is wired in 002. It is passed to the use cases and to `LogOnlyScheduler`
  as an option, never read from the environment.

Records about a whole schedule carry `engine` and list the run ids they concern.
