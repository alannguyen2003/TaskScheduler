---

description: "Task list for feature 003: Scheduler Engine"
---

# Tasks: Scheduler Engine

**Input**: Design documents from `specs/003-scheduler-engine/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: required. Constitution V says domain rules and use cases are written test-first, with
`FakeClock` and seeded randomness. Every port with two implementations gets a contract suite, and
the main flows get e2e tests for both engines (FR-039–FR-041). Within each phase, the test tasks
come first and must fail before the matching implementation task starts.

**Organization**: tasks are grouped by user story (spec.md). Stories 1–3 are P1, 4–5 are P2 and
6 is P3. Each task names its file and, through its path, its layer
(`packages/domain`, `packages/application`, `packages/infrastructure`, or a composition root in
`apps/`), as the workflow gate requires.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (a different file, and no dependency on an unfinished task)
- **[Story]**: the user story the task belongs to (US1–US6)
- ⚠️ **APPROVAL** marks a task that CLAUDE.md says to ask the user about first (rewriting or
  deleting a test). Do not start it without a yes. If the answer is no, follow the fallback in
  the task.

## Path conventions

The existing pnpm monorepo: `packages/{domain,application,infrastructure}/src/…`,
`apps/{api,worker}/src/…`, `apps/{api,worker}/test/…`. Test file suffixes select the Vitest
project: `*.unit.test.ts`, `*.contract.test.ts`, `*.int.test.ts` and `apps/*/test/**/*.e2e.test.ts`.

---

## Phase 1: Setup

**Purpose**: the branch, the one new dependency, and confirming the BullMQ API before anything
is built on it.

- [X] T001 Create and check out the branch `003-scheduler-engine` from `main`. Confirm that `.specify/feature.json` points at `specs/003-scheduler-engine`
- [X] T002 Add `bullmq` `^6.7` to `dependencies` in `packages/infrastructure/package.json` and run `pnpm install`. Check that `packages/domain/package.json` and `packages/application/package.json` are unchanged (Constitution VIII)
- [X] T003 BullMQ 6.7 API spike as a kept integration test in `packages/infrastructure/src/scheduling/bullmq/bullmq-api.int.test.ts`, on a Testcontainers Redis (follow `packages/infrastructure/src/health/redis-health-indicator.int.test.ts`). Pin down the behaviour research R11 relies on:
  - `add` with a custom `jobId` a second time is ignored;
  - `getJob` + `getState` for delayed, waiting and active jobs;
  - `job.remove()` on a delayed job;
  - inside a processor, `job.moveToDelayed(ts, token)` followed by `throw new DelayedError()` re-runs the same job id at `ts` without using an attempt;
  - `new Worker(…, { autorun: false })` + `run()`, and `close()` vs `close(true)` with an active job.

  If any of these differs from R11, update `specs/003-scheduler-engine/research.md` R11 (and `contracts/scheduler-engine.md` if needed) before starting T052

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: configuration, run and attempt state machines, ports, test doubles, migration
`0002_execution` and the repository changes that every story uses.

**⚠️ CRITICAL**: no user-story task can start until this phase is complete and every 001/002
test is still green.

### Configuration (`packages/infrastructure`)

- [X] T004 [P] Write failing tests in `packages/infrastructure/src/config/load-config.unit.test.ts` for the worker variables in [contracts/configuration.md](./contracts/configuration.md):
  - the defaults;
  - lower and upper bounds, with the reason texts (`must be an integer between 1 and 100`, `must be one of: fire_once, skip`);
  - the DB-engine variables are validated for both engine values;
  - the worker `SHUTDOWN_GRACE_MS` default is 30000 while the api's stays 10000;
  - none of the new variables is accepted as api config.
- [X] T005 Add `WORKER_CONCURRENCY`, `RETRY_BASE_DELAY_MS`, `RETRY_MAX_DELAY_MS`, `STALL_GRACE_MS`, `RESYNC_INTERVAL_MS`, `MISFIRE_POLICY`, `MISFIRE_THRESHOLD_MS`, `DB_POLL_INTERVAL_MS` and `DB_LEASE_MS` to the worker schema, and override the worker's `SHUTDOWN_GRACE_MS` default to 30000, in `packages/infrastructure/src/config/schema.ts` (and the camelCase mapping in `load-config.ts`). List them in `.env.example`. `env-example.unit.test.ts` must pass unchanged. Makes T004 pass

### Domain tests first (`packages/domain`)

- [X] T006 [P] Extend `packages/domain/src/schedules/task-run.unit.test.ts`. Cover every allowed and refused call of `start`, `succeed`, `scheduleRetry`, `fail` and `postpone` (data-model §1.1). Refused calls throw `InvalidStateTransitionError`. Also cover: version bump and `updatedAt` on each call; invariant I5 (`nextAttemptAt` set if and only if `pending`/`retrying`); `attemptCount` after `start`; the `isRunning`, `isLive` and `lastError` getters
- [X] T007 [P] Create `packages/domain/src/execution/retry-policy.unit.test.ts` for `backoffDelayMs`:
  - at base 2000 and max 60000, attempts 1, 2 and 3 fall in 1000–2000, 2000–4000 and 4000–8000;
  - r = 0 gives d/2 and r → 1 stays below d;
  - the cap holds for large n;
  - the result is rounded to whole milliseconds;
  - it never exceeds `maxMs`, checked over 1000 seeded values.
- [X] T008 [P] Create `packages/domain/src/schedules/run-attempt.unit.test.ts`:
  - `AttemptRecord.start` sets `outcome: running`, `lagMs = startedAt − dueAt` (negative values are kept), `id`, `runId` and `correlationId`;
  - `AttemptRecord.finish` handles `success`, `failed`, `timeout` and `stalled`, with error code and message;
  - finishing an attempt twice is refused;
  - invariant I8: `finishedAt ≥ startedAt`.
- [X] T009 [P] Extend `packages/domain/src/schedules/schedule.unit.test.ts`:
  - `rehydrate` keeps `running` runs, and `runningRun` returns the running run or `null`;
  - `openRuns` still holds only `pending`/`retrying`;
  - `pause`, `resume` and `cancel` never touch a `running` run, and every existing 002 case keeps its outcome;
  - `ScheduleChange.isEmpty` covers `newAttempts` and `finishedAttempts`.

### Domain implementation (`packages/domain`)

- [X] T010 [P] Create `packages/domain/src/execution/task-error.ts` with `TaskError { code, message, retryable }` (extends `Error`, not `DomainError`) and `RUN_ERROR_CODES` (`TASK_TIMEOUT`, `RUN_STALLED`, `EXECUTOR_ERROR`). Create `packages/domain/src/execution/execution-policy.ts` with `ExecutionPolicy`, `NextOccurrence`, `BeginAttemptDecision`, `SkipReason` and `FinishDecision` (data-model §1.3)
- [X] T011 [P] Implement `backoffDelayMs` in `packages/domain/src/execution/retry-policy.ts` (research R6). Makes T007 pass
- [X] T012 Implement `start`, `succeed`, `scheduleRetry`, `fail`, `postpone` and the new getters in `packages/domain/src/schedules/task-run.ts`. Add the five actions to `LifecycleAction` in `packages/domain/src/schedules/errors.ts`. Makes T006 pass
- [X] T013 Add `AttemptRecord extends RunAttempt { id, runId }` with `AttemptRecord.start` and `AttemptRecord.finish` in `packages/domain/src/schedules/run-attempt.ts`. The 002 `RunAttempt` read shape is unchanged, so the 002 read side and its fixtures need no update (data-model §1.5). Makes T008 pass
- [X] T014 Extend `packages/domain/src/schedules/schedule.ts`:
  - live runs in `rehydrate`, and the `runningRun` getter;
  - `ScheduleChange.newAttempts`/`finishedAttempts` and `isEmpty`;
  - the rule "every non-empty change bumps `version`; `updatedAt` changes only with `status`".

  `newAttempts` and `finishedAttempts` are optional (absent = empty), so 002's lifecycle changes and the 002 tests that compare whole changes keep their shape. Add a `ScheduleChange.of(partial)` helper that returns a change with every list present (data-model §1.4).

  Execution decisions come in the story phases. Makes T009 pass
- [X] T015 Export the new domain API (`execution/*`, the new `TaskRun`/`RunAttempt` members, `ScheduleChange` fields) from `packages/domain/src/index.ts`

### Application ports and shared helpers (`packages/application`)

- [X] T016 [P] Extend `packages/application/src/ports/scheduler.ts` with `EngineName`, `DeliveryHandler`, `SchedulerEngine extends SchedulerPort` (`name`, `start`, `stop({ drainMs })`, `check(signal)`) and the token `SCHEDULER_ENGINE`, per [contracts/scheduler-engine.md](./contracts/scheduler-engine.md). Replace the doc comment that promises `health()`
- [X] T017 [P] Create `packages/application/src/ports/random.ts` (`Random.next(): number` in `[0, 1)`, token `RANDOM`). Create `packages/application/src/ports/task-executor.ts` (`ExecutionContext`, `TaskExecutor`, `TaskExecutorRegistry`, token `TASK_EXECUTORS`), per [contracts/task-executor.md](./contracts/task-executor.md)
- [X] T018 Extend `packages/application/src/ports/schedule-repository.ts`:
  - `findByRunId(runId)`;
  - aggregates load live runs;
  - `save` inserts `newAttempts` and updates `finishedAttempts`;
  - run updates are conditional on the run's loaded `version`, and misses are reported in `skippedRunIds` (research R3, data-model §3.3).
- [X] T019 Move `packages/application/src/use-cases/schedules/handoff.ts` to `packages/application/src/use-cases/shared/handoff.ts` with `git mv`. Update the imports in `use-cases/schedules/lifecycle.ts` and `use-cases/schedules/submit-schedule.ts`, and set `ROUNDS = 3` in `lifecycle.ts`. All 002 use-case unit tests stay green with no assertion changes
- [X] T020 [P] Write `packages/application/src/use-cases/shared/save-with-retry.unit.test.ts`:
  - the decision is saved in round 1;
  - after `ConcurrentModificationError` it reloads and decides again;
  - after 3 lost rounds it throws;
  - an empty change is not saved and returns the decision.
- [X] T021 Implement `saveWithRetry(load, decide, rounds = 3)` in `packages/application/src/use-cases/shared/save-with-retry.ts`. Makes T020 pass

### Test doubles and contract suites (`packages/application/src/testing`)

- [X] T022 [P] Create `packages/application/src/testing/seeded-random.ts` (mulberry32) with `seeded-random.unit.test.ts` (the same seed gives the same sequence, values stay in `[0, 1)`)
- [X] T023 [P] Create `packages/application/src/testing/random.contract.ts` with `describeRandomContract(t, label, harness)`. It checks that 10 000 calls of `next()` all return finite numbers in `[0, 1)`, never throw, and are not all equal. Run it against `SeededRandom` in `packages/application/src/testing/seeded-random.contract.test.ts`. Export it from `packages/application/src/testing/index.ts` (Constitution V)
- [X] T024 [P] Create `packages/application/src/testing/scripted-executor.ts`. Script per call: `succeed`, `failRetryable`, `failPermanent`, `hang`, `hangIgnoringSignal`, `throwUnclassified`. It records the type, run id, attempt and signal of every call. Add `scripted-executor.unit.test.ts`
- [X] T025 [P] Create `packages/application/src/testing/execution-builders.ts` with helpers that seed `running` and `retrying` runs with their attempt rows, for unit and contract tests
- [X] T026 ⚠️ **APPROVAL** Extend `packages/application/src/testing/schedule-repository.contract.ts`:
  - live runs are loaded, including by `findByRunId`;
  - attempts are inserted and finished;
  - run writes are guarded by version, with misses in `skippedRunIds`;
  - cancel-then-create and claim-then-materialise sequences save cleanly.

  This **rewrites** the 002 case "skips a run that is no longer open and reports it" to the version-guard rule. Both harnesses' `forceRunStatus` (`in-memory-schedule-store.contract.test.ts`, `prisma-schedule-repository.int.test.ts`) must also bump the run's `version`, as a real concurrent write does; otherwise the guard cannot see the change. Ask the user before editing that case and those helpers. If they decline, stop and propose a plan change (research R3 depends on it)
- [X] T027 Update `packages/application/src/testing/in-memory-schedule-store.ts` (`InMemoryScheduleRepository`): live runs, attempts, `findByRunId`, version-guarded run writes, and a `beforeSave` hook for race tests. `in-memory-schedule-store.contract.test.ts` passes the extended contract from T026
- [X] T028 Export the new ports, `saveWithRetry` and the handoff helpers from `packages/application/src/index.ts`. Export `SeededRandom`, `ScriptedExecutor` and the execution builders from `packages/application/src/testing/index.ts`

### Persistence (`packages/infrastructure`)

- [X] T029 Add the `SchedulerJob` model (`@@map("scheduler_jobs")`, data-model §3.1) to `packages/infrastructure/prisma/schema.prisma`. Generate the new migration with `pnpm db:migrate:dev --create-only` and name its folder `packages/infrastructure/prisma/migrations/0002_execution/`. Hand-add to `migration.sql`:
  - the two `CHECK` constraints;
  - `task_runs_one_running_per_schedule`;
  - `task_runs_one_pending_per_schedule`.

  Never edit `0000_baseline` or `0001_schedules`
- [X] T030 Extend `packages/infrastructure/src/persistence/prisma/migrations.int.test.ts`:
  - `scheduler_jobs` columns, `UNIQUE(run_id, attempt_no)` and the checks;
  - a second `running` run or a second `pending` run for one schedule is rejected;
  - `retrying` runs are not limited.

  Add `scheduler_jobs` to `truncate` in `packages/infrastructure/src/persistence/prisma/test-database.ts`
- [X] T031 [P] Create `packages/infrastructure/src/persistence/prisma/run-attempt.mapper.ts` (both directions) with `run-attempt.mapper.unit.test.ts`. Switch `prisma-schedule-queries.ts` to it, and keep `prisma-schedule-queries.int.test.ts` green
- [X] T032 Update `packages/infrastructure/src/persistence/prisma/prisma-schedule-repository.ts`:
  - load live runs, and add `findByRunId`;
  - insert and finish attempts;
  - guard run updates by version;
  - follow the write order in data-model §3.3: schedule, run updates, run inserts, attempts.

  `prisma-schedule-repository.int.test.ts` runs the extended contract from T026
- [X] T033 [P] Create `packages/infrastructure/src/random/math-random.ts` (`MathRandom implements Random`), with `packages/infrastructure/src/random/math-random.contract.test.ts` running `describeRandomContract`. Export it from `packages/infrastructure/src/index.ts`
- [X] T034 Checkpoint: `pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test:unit && pnpm test:contract && pnpm test:integration` all pass, including every 001/002 test

**Checkpoint**: the foundation is ready, and 002 behaviour is unchanged.

---

## Phase 3: User Story 1: due runs execute on time, once, and are recorded (Priority: P1) 🎯 MVP

**Goal**:
- a handed-off one-off run is delivered by the active engine, claimed once, and executed by the stub under a timeout;
- it is recorded with one complete attempt and ends as `success` with a `completed` schedule;
- both engines work, and the api hands runs off to the real engine.

**Independent Test**: with each engine, create one-off schedules due a few seconds ahead (worker
e2e). Each run becomes `success` shortly after its due time, has exactly one attempt with all
times recorded, and its schedule becomes `completed`. Re-deliver the same run by hand, and nothing
executes a second time. The engine contract suite passes for both engines.

### Tests for User Story 1 ⚠️ write first, they must fail

- [X] T035 [P] [US1] Create `packages/domain/src/schedules/schedule-execution.unit.test.ts` (decision tables). Cover:
  - `beginAttempt` rules 1–4 (`schedule_not_active`, `run_not_open`, `attempt_mismatch`, `stale_delivery`), each with an empty change;
  - rule 8 for a one-off run: claim, run `running`, a new attempt with `dueAt = scheduledAt`, `lagMs`, `correlationId` and `outcome: running`;
  - a second delivery after the claim → `run_not_open`;
  - `finishAttempt` success: run `success` with the result, a one-off goes `active → completed` and `paused → completed`, a `cancelled` schedule stays `cancelled`;
  - a late finish (run no longer `running` with that attempt) → `late` with an empty change;
  - invariants I3, I4 and I6.
- [X] T036 [P] [US1] Create `packages/application/src/use-cases/execution/run-executor-with-timeout.unit.test.ts` with `FakeClock` and `ScriptedExecutor`. Cover:
  - success;
  - a `TaskError` is passed through;
  - an unclassified throw → `EXECUTOR_ERROR`, retryable, message clipped to 500 characters;
  - the timeout fires exactly at `timeoutMs`, the signal is aborted with a `TaskTimeoutError` reason, and the result is `TASK_TIMEOUT` (retryable), also with `hangIgnoringSignal`;
  - the timer is cancelled when the executor settles first;
  - a result over 64 KB → `EXECUTOR_ERROR`, permanent (X1).
- [X] T037 [P] [US1] Create `packages/application/src/execution/stub-task-executor.unit.test.ts`: the result is `{ stub: true, type, runId, attempt }`, returned at once (FR-031). Create `packages/application/src/execution/map-task-executor-registry.unit.test.ts`: it throws on a missing or duplicate `TaskType`, and `get` returns the executor for each type
- [X] T038 [P] [US1] Create `packages/application/src/testing/task-executor.contract.ts` (`describeTaskExecutorContract`, X1, X2, X4 and X5) per [contracts/task-executor.md](./contracts/task-executor.md#suite). Run it in `packages/application/src/execution/stub-task-executor.contract.test.ts` (once per `TaskType`) and `packages/application/src/testing/scripted-executor.contract.test.ts` (`succeed`, `failRetryable`, `failPermanent`, `hang`). Export it from `packages/application/src/testing/index.ts`
- [X] T039 [P] [US1] Create `packages/application/src/use-cases/execution/execute-run.unit.test.ts` (US1 part) with `FakeClock`, `SeededRandom`, `ScriptedExecutor`, `RecordingScheduler`, the in-memory store and `InMemoryLogger`. Cover:
  - a due one-off ends as `success` with one attempt;
  - an unknown run → `run.delivery_skipped` (`run_not_found`, warn), and the call resolves;
  - a paused or cancelled schedule → skipped, nothing changes;
  - a duplicate delivery is a no-op;
  - two concurrent deliveries forced through the `beforeSave` hook → the executor runs once (US1 scenario 3);
  - a timed-out attempt is recorded with outcome `timeout` and `TASK_TIMEOUT`;
  - a repository failure on load or save → `run.handling_failed` is logged with its `stage` (and `scheduleId`, or `null` before the load), then `execute` rejects (redelivery, R2);
  - an unknown run's `run.delivery_skipped` carries `scheduleId: null`;
  - records carry `correlationId`, `originCorrelationId`, `deliveryCorrelationId`, `scheduleId`, `runId`, `attempt` and `engine`, and the payload and result are never logged.
- [X] T040 [P] [US1] Create the engine contract suite `packages/application/src/testing/scheduler-engine.contract.ts`: `describeSchedulerEngineContract(t, label, harness)` with obligations E1–E13 (E13 uses the harness's `outage()`) and the `SchedulerEngineHarness` from [contracts/scheduler-engine.md](./contracts/scheduler-engine.md). It also calls 002's `describeSchedulerProducerContract` and imports nothing from vitest. Export it from `packages/application/src/testing/index.ts`
- [X] T041 [P] [US1] Create `apps/worker/test/support/worker-harness.ts`, an in-process worker for e2e tests:
  - Testcontainers Postgres (migrated) and Redis, following `apps/api/test/support/postgres.ts`;
  - the engine is a parameter and the `TaskExecutorRegistry` can be overridden;
  - schedules are created through the `CreateSchedule` use case, with the engine as producer;
  - helpers: wait for run status, read attempts, `crash()` (drop without drain) and `stop()`.
- [X] T042 [US1] Create `apps/worker/test/execution-flows.e2e.test.ts` (US1 part), run for each engine (`bullmq`, `db`) × each task type (`FILE_READ`, `FILE_IMPORT`, `FORM_FILL`, `EMAIL`, with `SAMPLE_PAYLOADS`; Constitution V):
  - a one-off due in 2 s ends as `success`, its result is the stub's `{ stub: true, type, runId, attempt }`, and it has one attempt (`dueAt`, `startedAt ≥ dueAt`, `finishedAt`, `lagMs < 2000`), and the schedule is `completed`;
  - handing off the same run and attempt again by hand records no second attempt and makes no second executor call.

### Implementation for User Story 1

- [X] T043 [US1] In `packages/domain/src/schedules/schedule.ts`, implement `beginAttempt` rules 1–4 and 8 (the claim; no cron materialisation yet), and `finishAttempt` for the success and late branches. Makes the T035 cases pass
- [X] T044 [P] [US1] Implement `packages/application/src/execution/stub-task-executor.ts` and `packages/application/src/execution/map-task-executor-registry.ts`. Makes T037 pass
- [X] T045 [US1] Implement `packages/application/src/use-cases/execution/run-executor-with-timeout.ts`: a race between `Clock.delay` and the executor, with an `AbortController` (research R5). Makes T036 pass
- [X] T046 [US1] Implement `packages/application/src/use-cases/execution/execute-run.ts` (research R4):
  - a correlation scope per delivery;
  - `findByRunId`;
  - `beginAttempt` through `saveWithRetry`, then hand off `toHandOff`;
  - run the executor;
  - `finishAttempt` through `saveWithRetry`;
  - log `run.delivery_skipped`, `run.attempt_started`, `run.attempt_succeeded`, `run.attempt_timed_out`, `run.late_result_discarded`, `run.handling_failed` and `schedule.completed` per [contracts/logging.md](./contracts/logging.md).

  Makes T039 pass
- [X] T047 [US1] Export `ExecuteRun`, `StubTaskExecutor` and `MapTaskExecutorRegistry` from `packages/application/src/index.ts`
- [X] T048 [P] [US1] Implement `packages/infrastructure/src/scheduling/db-polling/db-polling-scheduler.ts` per research R12:
  - an upsert that leaves leased rows alone;
  - `unscheduleRun` deletes only unleased rows;
  - a claim loop with `FOR UPDATE SKIP LOCKED`, and `$now` taken from the `Clock`;
  - lease `DB_LEASE_MS`, delete on resolve, and on reject unlock with `due_at = now + 5 s`;
  - at most `concurrency` in flight;
  - a polling error (database down) is logged and the loop keeps going (E13);
  - `stop({ drainMs })`, and `check` = `SELECT 1`;
  - log `engine.error`/`engine.redelivery_scheduled` (the latter with `scheduleId: null`).
- [X] T049 [P] [US1] Create `packages/infrastructure/src/scheduling/db-polling/db-polling-scheduler.int.test.ts`. It runs `describeSchedulerEngineContract` on a Testcontainers Postgres with every migration applied, poll 100 ms and lease 2 s. The harness's `outage` stops and starts the container
- [X] T050 [P] [US1] Implement `packages/infrastructure/src/scheduling/bullmq/bullmq-connections.ts`: ioredis clients from `REDIS_URL`. The `Worker` client uses `maxRetriesPerRequest: null`; the `Queue` client uses `enableOfflineQueue: false`; both connect lazily
- [X] T051 [P] [US1] Create `packages/infrastructure/src/scheduling/bullmq/bullmq-scheduler.int.test.ts`. It runs `describeSchedulerEngineContract` on a Testcontainers Redis, with a unique queue prefix per test and short `lockDuration`/`stalledInterval`
- [X] T052 [US1] Implement `packages/infrastructure/src/scheduling/bullmq/bullmq-scheduler.ts` per research R11, as confirmed by T003:
  - queue `task-runs`, job id `${runId}-a${attempt}`, `attempts: 1`, remove on complete and on fail;
  - an upsert through `getJob`;
  - `unscheduleRun` removes attempts 1–10;
  - on handler rejection, `moveToDelayed(now + 5000)` + `DelayedError`, logging `engine.redelivery_scheduled` with `scheduleId: null`;
  - `Queue`/`Worker` `error` events are logged as `engine.error`, never thrown (E13);
  - `stop` = `close()` raced against `drainMs`, then `close(true)`;
  - `check` = `PING`.

  Makes T051 pass
- [X] T053 [US1] Export `BullMqScheduler` and `DbPollingScheduler` (and their option types) from `packages/infrastructure/src/index.ts`
- [X] T054 [US1] In `apps/api/src/composition/scheduling.module.ts`, bind `SCHEDULER` to `BullMqScheduler` or `DbPollingScheduler` according to `SCHEDULER_ENGINE` (FR-005). The api uses only the producer half. Connections are lazy and closed on module destroy. The existing api e2e tests stay green (they override `SCHEDULER`)
- [X] T055 [US1] Create `apps/api/test/engine-handoff.e2e.test.ts` (FR-005), for each engine against Testcontainers Postgres and Redis:
  - `POST /api/schedules` creates a delivery with the run's `dueAt` and the request's correlation id: a delayed BullMQ job `${runId}-a1`, or a `scheduler_jobs` row;
  - pause removes the delivery;
  - resume restores it.
- [X] T056 [US1] Create `apps/worker/src/composition/persistence.module.ts` (`@Global` `PRISMA_CLIENT`, moved out of `apps/worker/src/composition/health.module.ts`, as the api did in 002). Readiness behaviour is unchanged
- [X] T057 [US1] Create `apps/worker/src/composition/scheduling.module.ts`: `SCHEDULER_ENGINE` is bound by `SCHEDULER_ENGINE` with `WORKER_CONCURRENCY` and the DB poll/lease options, and `SCHEDULER` is an alias of the same instance. Also bind `CRON_CALCULATOR` and `RANDOM` (`MathRandom`)
- [X] T058 [US1] Create `apps/worker/src/composition/execution.module.ts`:
  - the Prisma schedule repository;
  - `TASK_EXECUTORS` = `MapTaskExecutorRegistry` with a `StubTaskExecutor` for each of the four task types;
  - one frozen `ExecutionPolicy` from config;
  - `ExecuteRun` through `useFactory`.

  Import the new modules in `apps/worker/src/worker.module.ts`
- [X] T059 [US1] In `apps/worker/src/bootstrap.ts`, start the engine with `ExecuteRun.execute` as handler after `app.ready`, and log `engine.started`. Call `engine.stop` before the heartbeat stops on shutdown; US6 sets the final order and limits. Update `apps/worker/src/bootstrap.unit.test.ts`. Makes T042 pass

**Checkpoint**: the MVP. One-off runs execute on time with either engine, exactly once, and are
fully recorded.

---

## Phase 4: User Story 2: failed attempts are retried with backoff, then given up (Priority: P1)

**Goal**: implement the failure matrix of `finishAttempt` (FR-018–FR-021): equal-jitter retries,
permanent failure, exhausted attempts, retries held while paused, and cancelled-after-failure.

**Independent Test**: with `FakeClock`, `SeededRandom` and `ScriptedExecutor`, script failures
and check attempts, planned retry times, final statuses and recorded errors. Then run
retry → failed end to end on both engines.

### Tests for User Story 2 ⚠️ write first, they must fail

- [X] T060 [P] [US2] Extend `packages/domain/src/schedules/schedule-execution.unit.test.ts` with the `finishAttempt` failure matrix (data-model §1.3):
  - not retryable → `failed`;
  - retryable but attempts exhausted → `failed`;
  - `maxAttempts = 1` → `failed`;
  - retryable with schedule `active` → `retrying` at `now + backoff(n)`, with `lastError`, handed off as attempt n+1;
  - retryable with schedule `paused` → `retrying`, not handed off;
  - retryable with schedule `cancelled` → `cancelled` (`USER_CANCELLED`) in one change, and the attempt stays recorded;
  - final failure of a one-off → schedule `completed` from `active` or `paused`;
  - a retry's attempt `dueAt` = the run's `nextAttemptAt` at claim.
- [X] T061 [P] [US2] Extend `packages/application/src/use-cases/execution/execute-run.unit.test.ts` with US2 scenarios 1–8:
  - fail, fail, success → 3 attempts, run `success`;
  - always failing → exactly 3 attempts, run `failed`, one-off `completed`;
  - permanent failure on attempt 1 → `failed`;
  - waits fall in 1–2 s, 2–4 s and 4–8 s with `SeededRandom`;
  - an unclassified throw → `EXECUTOR_ERROR`, and the worker continues;
  - `maxAttempts = 1` → no retry;
  - paused: held, then 002's `ResumeSchedule` hands it off;
  - cancelled during execution → `cancelled`/`USER_CANCELLED`;
  - FR-021: a retry hand-off that fails → the run stays `retrying` and `schedule.handoff_failed` is logged.

### Implementation for User Story 2

- [X] T062 [US2] Implement the failure branches of `finishAttempt` in `packages/domain/src/schedules/schedule.ts`, using `backoffDelayMs` and `random`. Makes T060 pass
- [X] T063 [US2] In `packages/application/src/use-cases/execution/execute-run.ts`, pass `random.next()` into `finishAttempt` and hand off the planned retry after commit. Log `run.attempt_failed` (with `err` only for unclassified errors), `run.retry_scheduled`, `run.retry_held`, `run.failed` and `run.cancelled_after_failure`. Makes T061 pass
- [X] T064 [US2] Extend `apps/worker/test/execution-flows.e2e.test.ts` for both engines, with `RETRY_BASE_DELAY_MS=100` and a scripted executor:
  - retryable twice then success → 3 attempts, `success`;
  - always retryable → `failed` after `maxAttempts`;
  - a timeout (`hang`, `timeoutMs` 1000, the smallest value 002's `TIMEOUT_MS_RANGE` accepts) → outcome `timeout`, then a retry.

**Checkpoint**: Stories 1 and 2 work: runs execute, fail, retry and give up correctly on both
engines.

---

## Phase 5: User Story 3: recurring schedules keep firing, without pile-ups (Priority: P1)

**Goal**:
- the next occurrence is materialised when the first attempt is claimed;
- overlap skips a new occurrence and postpones a retry;
- misfire `fire_once`/`skip` is applied at start time;
- the "next run time" follows FR-043.

**Independent Test**: with a controlled clock, drive an every-minute schedule through several
occurrences, a long-running occurrence, an overlapping retry and a simulated outage under each
misfire policy. Check which runs exist, their statuses and their cancel reasons.

### Tests for User Story 3 ⚠️ write first, they must fail

- [X] T065 [P] [US3] Extend `packages/domain/src/schedules/schedule-execution.unit.test.ts`. `beginAttempt`:
  - rule 5 (overlap on attempt 1 → `cancelled(OVERLAP_SKIPPED)`, no attempt, next occurrence created);
  - rule 6 (overlap on a retry → `postponed(now + backoff(attemptCount))`, count unchanged, the same attempt handed off again);
  - rule 7 (`skip` policy, cron, attempt 1, later than the threshold → `MISFIRE_SKIPPED` + next occurrence);
  - `fire_once` executes;
  - a one-off is never misfire-skipped;
  - a run within the threshold executes;
  - overlap is checked before misfire;
  - a cron attempt-1 claim creates the next `pending` run in the same change;
  - no new run when a live run already has `next.at`;
  - a stale delivery after a postpone → `stale_delivery`;
  - only a `running` run counts as overlapping, not a `retrying` one.

  `ensureNextOccurrence`: creates a run only for an `active` cron schedule without a `pending` run. Invariants I1, I2 and I7
- [X] T066 [P] [US3] Extend `packages/application/src/use-cases/execution/execute-run.unit.test.ts` with US3 scenarios 1–7 (`StubCronCalculator`):
  - `next` is computed from `max(scheduledAt, now)` in the schedule's timezone, and the materialised run is handed off;
  - delivering the 10:00 run twice creates the 10:01 run once;
  - overlap skip and retry postponement, with the same attempt handed off again;
  - an outage under `fire_once` → one catch-up, and the next run is after now;
  - an outage under `skip` → `MISFIRE_SKIPPED`;
  - a retry and a first attempt racing through `beforeSave` → exactly one starts.

  Scenario 8 (DST) stays covered by 002's `describeCronCalculatorContract`. This test only checks that the timezone and base time are passed through
- [X] T067 [P] [US3] Extend `packages/infrastructure/src/persistence/prisma/prisma-schedule-repository.int.test.ts` with real-database saves under the partial unique indexes:
  - claim + materialise in one save;
  - overlap skip (cancel) + materialise in one save;
  - two concurrent claims of different runs of one schedule → one `ConcurrentModificationError`, never two `running` runs.
- [X] T068 [P] [US3] Create `apps/api/test/next-run-time.e2e.test.ts` (FR-043). Seed a recurring schedule with a `retrying` run and a `pending` run (via the repository). `GET /api/schedules/{id}` and the list sort show the earlier of the two due times, and `null` when the schedule is paused. The 002 query is not changed; if this test fails, stop and raise it (plan note on FR-043)

### Implementation for User Story 3

- [X] T069 [US3] Implement `beginAttempt` rules 5–7, next-occurrence materialisation on a cron attempt-1 claim and on a skip (no-op if the time already exists), and `ensureNextOccurrence`, in `packages/domain/src/schedules/schedule.ts`. Makes T065 pass
- [X] T070 [US3] In `packages/application/src/use-cases/execution/execute-run.ts`, compute `next` (`CronCalculator.nextAfter(expr, tz, max(scheduledAt, now))` + `ids.next()`) before each decision round for a cron schedule, and pass `random.next()` for postponement. Hand off the materialised run or the postponed retry after commit. Log `run.overlap_skipped`, `run.retry_postponed`, `run.misfire_skipped` and `run.next_materialized` (`trigger`). Makes T066 and T067 pass

**Checkpoint**: all P1 stories are done. One-off and recurring schedules execute with retry,
overlap and misfire rules on both engines.

---

## Phase 6: User Story 4: work survives crashes, restarts and engine switches (Priority: P2)

**Goal**:
- stalled-run recovery;
- resync at startup and periodically (lookahead hand-off and repair of missing occurrences);
- two workers never execute a run twice.

**Independent Test**:
- kill a worker mid-attempt and let recovery run;
- create runs while the worker is down and restart it;
- switch engines between restarts, and wipe the engine's state;
- run two workers over 200 runs.

Every run reaches its expected final status with exactly one execution per attempt.

### Tests for User Story 4 ⚠️ write first, they must fail

- [X] T071 [P] [US4] Create the port `packages/application/src/ports/execution-queries.ts` (`HandOffCandidate`, `StalledCandidate`, `ExecutionQueries`, token `EXECUTION_QUERIES`; data-model §2.2). Export it from `packages/application/src/index.ts`
- [X] T072 [P] [US4] Create `packages/application/src/testing/execution-queries.contract.ts`:
  - `findDueForHandOff` returns only `pending`/`retrying` runs of `active` schedules with `nextAttemptAt ≤ until`, ordered by run id, paged with `afterRunId`/`limit`, with `attempt = attemptCount + 1` and the origin correlation id;
  - `findStalled` uses each schedule's `timeout_ms` + grace and only the current attempt;
  - `findActiveCronWithoutPending` excludes one-off, paused and cancelled schedules, and cron schedules that have a pending run.

  Export it from `packages/application/src/testing/index.ts`
- [X] T073 [P] [US4] Extend `packages/domain/src/schedules/schedule-execution.unit.test.ts` with `recoverStalled`: a stalled attempt gets outcome `stalled` and `RUN_STALLED` (retryable), then the T060 matrix applies; recovering a run that is no longer `running` with that attempt → `late`, empty
- [X] T074 [P] [US4] Create `packages/application/src/use-cases/execution/recover-stalled-runs.unit.test.ts`:
  - a stalled run is recovered and its retry handed off;
  - two recoverers racing through `beforeSave` → recovered once (FR-026);
  - the original executor finishing after recovery → `run.late_result_discarded`, and the run keeps the recovery outcome (US4 scenario 2);
  - `stall_recovery.completed` with `recovered`.
- [X] T075 [P] [US4] Create `packages/application/src/use-cases/execution/resync-scheduler.unit.test.ts`:
  - `pending` and `retrying` runs of active schedules within `now + lookahead` are handed off with the right attempt and due time;
  - runs of paused, cancelled and completed schedules are not handed off;
  - paging covers more than 500 runs;
  - an active cron schedule with no `pending` run is repaired and the new run handed off;
  - a second pass gives the same deliveries in `RecordingScheduler`, never a second one;
  - a failed hand-off is logged and the pass continues;
  - `resync.completed` reports `handedOff`, `repaired`, `durationMs` and `trigger`.
- [X] T076 [P] [US4] Create `apps/worker/src/lifecycle/periodic-job.unit.test.ts` (`FakeClock`):
  - it runs every interval;
  - a new pass never starts while the previous one runs;
  - each pass has a fresh correlation scope;
  - an error is logged and never thrown;
  - `stop()` waits for the current pass and prevents the next.

### Implementation for User Story 4

- [X] T077 [US4] Create `packages/application/src/testing/in-memory-execution-queries.ts` over `InMemoryScheduleStore`, with `in-memory-execution-queries.contract.test.ts` running the T072 suite. Export it from `packages/application/src/testing/index.ts`
- [X] T078 [US4] Create `packages/infrastructure/src/persistence/prisma/prisma-execution-queries.ts` with `prisma-execution-queries.int.test.ts` running the T072 suite on Testcontainers Postgres. Use the existing indexes named in data-model §3.2. Export it from `packages/infrastructure/src/index.ts`
- [X] T079 [US4] Implement `recoverStalled` in `packages/domain/src/schedules/schedule.ts` (`finishAttempt` with outcome `stalled`). Makes T073 pass
- [X] T080 [US4] Implement `packages/application/src/use-cases/execution/recover-stalled-runs.ts` (research R9): `findStalled(now, stallGraceMs, 100)`, `recoverStalled` through `saveWithRetry`, hand off retries, log `run.stalled_recovered`. Makes T074 pass
- [X] T081 [US4] Implement `packages/application/src/use-cases/execution/resync-scheduler.ts` (research R10): a lookahead hand-off paged by 500, then repair through `findActiveCronWithoutPending`, `ensureNextOccurrence` and `saveWithRetry`. Log `resync.completed`/`resync.failed`. Export both use cases from `packages/application/src/index.ts`. Makes T075 pass
- [X] T082 [US4] Implement `apps/worker/src/lifecycle/periodic-job.ts`. Makes T076 pass
- [X] T083 [US4] Wire `EXECUTION_QUERIES`, `RecoverStalledRuns` (`stallGraceMs`) and `ResyncScheduler` (`lookaheadMs = 2 × RESYNC_INTERVAL_MS`) in `apps/worker/src/composition/execution.module.ts`. In `apps/worker/src/bootstrap.ts`, after the engine starts:
  - run a startup resync in the background (`trigger: startup`);
  - then start the periodic resync and stalled recovery every `RESYNC_INTERVAL_MS`.

  Update `bootstrap.unit.test.ts`
- [X] T084 [US4] Create `apps/worker/test/stall-recovery.e2e.test.ts` for both engines: a `hangIgnoringSignal` executor, `crash()` the worker mid-attempt, start a second worker with short `STALL_GRACE_MS`/`RESYNC_INTERVAL_MS` → the attempt is `stalled`/`RUN_STALLED` and the retry succeeds (SC-006)
- [X] T085 [US4] Create `apps/worker/test/resync-restart.e2e.test.ts` (SC-003). Every case ends with all runs `success` and exactly one attempt each:
  - runs created while no worker runs are executed after start;
  - an engine switch `bullmq → db` and `db → bullmq` between restarts;
  - the engine's own state wiped (Redis `FLUSHALL`, `TRUNCATE scheduler_jobs`);
  - a recurring schedule whose `pending` run was deleted is repaired;
  - with 2 000 `pending` runs seeded within the lookahead, a separate run due 3 s after the worker starts still starts within 5 s of its due time while the startup resync runs (FR-029).
- [X] T086 [US4] Create `apps/worker/test/two-workers.e2e.test.ts` (SC-002) for both engines: two workers and 200 runs, each handed off twice. Expect 200 executor calls in total (one per run), 200 single-attempt runs, and calls from both workers

**Checkpoint**: nothing is lost or duplicated across crashes, restarts, engine switches and
multiple workers.

---

## Phase 7: User Story 5: maintainers choose the engine, and both behave the same (Priority: P2)

**Goal**: readiness reflects the active engine in both apps, invalid engine configuration fails
fast, the timing target is measured for both engines, and per-engine operation is documented.

**Independent Test**: run the engine contract suite against each engine (T049, T051). Start the
stack once per engine and run the main flows. Stop the engine's backing store: `/ready` returns 503
while creating a task still returns 201.

### Tests for User Story 5 ⚠️ write first, they must fail

- [X] T087 [P] [US5] Create `apps/api/test/readiness-engine.e2e.test.ts` (FR-035), once per engine:
  - `/ready` is 200 with `checks.engine = ok`;
  - with the backing store stopped (Redis for `bullmq`, Postgres for `db`), `/ready` is 503 with `checks.engine = down`;
  - for `bullmq`, `POST /api/schedules` still answers 201, the run stays `pending`, and `schedule.handoff_failed` is logged;
  - after restore, `/ready` is 200 again.
- [X] T088 [P] [US5] Extend `apps/worker/test/config.e2e.test.ts`: an unknown `SCHEDULER_ENGINE` and each invalid new variable (e.g. `WORKER_CONCURRENCY=0`, `MISFIRE_POLICY=never`) stop the worker with exit code 78 and the reason in the log
- [X] T089 [P] [US5] Create `packages/infrastructure/src/scheduling/engine-timing.int.test.ts` (SC-001): 200 deliveries per engine at default settings, under the concurrency cap. Expect p95 start delay ≤ 2 s, max ≤ 5 s and no early delivery. Print the sample per engine
- [X] T090 [P] [US5] Create `apps/worker/test/outage.e2e.test.ts` (FR-036). In every case the worker process stays alive and emits no unhandled error. After restore the run executes once, with exactly one attempt. Cases, by engine and the service that goes down:
  - `db`, Postgres stopped for 5 s while a run is due: the polling loop fails, so `engine.error` is logged and no delivery reaches `ExecuteRun`. After restore the row is claimed and the run executes;
  - `bullmq`, Postgres stopped for 5 s while a run is due: the delivery reaches `ExecuteRun` and loading fails, so `run.handling_failed` (`stage: load`, `scheduleId: null`) is logged, then `engine.redelivery_scheduled`. The run executes on a redelivery after restore;
  - `bullmq`, Redis stopped for 5 s while a run is due: `engine.error` is logged. After restore the delayed job is delivered and the run executes.

  Each case asserts only the records listed for it

### Implementation for User Story 5

- [X] T091 [US5] Make the readiness indicator named `engine` the active `SchedulerEngine` (`check`), in:
  - `apps/api/src/composition/health.module.ts` (the api resolves the engine instance bound in `scheduling.module.ts`);
  - `apps/worker/src/composition/health.module.ts` (remove the worker's `REDIS_CLIENT` provider).

  `RedisHealthIndicator` stays exported, with its integration test (research R17). Makes T087 pass
- [X] T092 [US5] ⚠️ **APPROVAL** Delete the now-unused `packages/infrastructure/src/scheduling/log-only-scheduler.ts`, its `log-only-scheduler.contract.test.ts` and its export in `packages/infrastructure/src/index.ts`. Ask the user first. If they decline, leave all three as they are and mark this task done with the note "kept by decision". **Done: approved and deleted (2026-12-05).**
- [X] T093 [US5] Add an "Execution and engines" section to `README.md`:
  - choosing `SCHEDULER_ENGINE`;
  - switching engines safely (stop the worker, change, start; resync recovers);
  - the new worker settings;
  - running the engine contract suite and the e2e tests per engine;
  - the stub executor stands in until 004.

**Checkpoint**: both engines are selectable, observable and proven equivalent.

---

## Phase 8: User Story 6: workers stop cleanly (Priority: P3)

**Goal**:
- on SIGTERM the worker stops intake and drains in-flight attempts up to `SHUTDOWN_GRACE_MS`;
- it then stops its periodic jobs and connections and exits 0 within the limit + 5 s;
- cut-off attempts stay `running` for stalled recovery.

**Independent Test**: start several long scripted attempts, send the stop signal, and check
what finishes, what is left `running`, the exit code and the elapsed time.

### Tests for User Story 6 ⚠️ write first, they must fail

- [X] T094 [P] [US6] Extend `apps/worker/src/bootstrap.unit.test.ts`:
  - the shutdown order is `engine.stop({ drainMs: SHUTDOWN_GRACE_MS })` → stop the periodic jobs → stop the heartbeat → `app.close()`;
  - `createGracefulShutdown` gets `graceMs = SHUTDOWN_GRACE_MS + 5000`;
  - a drain that hits its limit still exits 0;
  - a hang in the later steps forces exit 1;
  - an idle worker exits at once.
- [X] T095 [P] [US6] Create `apps/worker/test/worker-shutdown.e2e.test.ts` for both engines (SC-010):
  - two 1 s attempts in flight + stop → both recorded `success`, exit 0, no new delivery taken after stop;
  - a `hangIgnoringSignal` attempt with `SHUTDOWN_GRACE_MS=2000` → the worker exits within 2 s + 5 s, and the run stays `running`;
  - runs due during shutdown are executed by the next worker.

### Implementation for User Story 6

- [X] T096 [US6] Implement the shutdown order and limits in `apps/worker/src/bootstrap.ts` (research R13). Log `engine.stopped` (`drained`, `abandoned`) between `app.shutdown_started` and `app.shutdown_completed`. Makes T094 and T095 pass
- [X] T097 [P] [US6] Set the worker's `stop_grace_period: 40s` in `docker-compose.yml` (the api keeps 15 s)

**Checkpoint**: every user story is complete.

---

## Phase 9: Polish and cross-cutting concerns

- [X] T098 [P] Update `docs/architecture.md` §3, §4, §6, §7 and §8 with the deviations in research R20:
  - `paused → completed`;
  - the producer/consumer split and `check`;
  - BullMQ remove-and-re-add;
  - the application clock in SQL;
  - retry postponement on overlap;
  - misfire at start only;
  - the resync lookahead and repair;
  - cancelled after failure;
  - the worker shutdown default.

  Do not copy assignment text
- [X] T099 [P] Logging audit against [contracts/logging.md](./contracts/logging.md): every event in the table is emitted by the named service, at the named level, with its extra fields, and is asserted in at least one unit test with `InMemoryLogger`. No record contains a payload or a result (a test that scans captured records for the seeded payload values)
- [X] T100 Run the Definition of Done: `pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test`. Both `bullmq-scheduler.int.test.ts` and `db-polling-scheduler.int.test.ts` are green. No `any`/`@ts-ignore` without a comment
- [X] T101 Run [quickstart.md](./quickstart.md) sections 2–5 on `docker compose up --build`, once with `SCHEDULER_ENGINE=bullmq` and once with `db`: scenarios A–C, the engine switch, readiness during a Redis outage, and graceful shutdown. Record any mismatch and fix the code or the spec artifacts before closing

---

## Dependencies and execution order

### Phase dependencies

- **Setup (Phase 1)**: none. T003 must finish before T052.
- **Foundational (Phase 2)**: depends on Setup. It **blocks every story**.
- **US1 (Phase 3)**: depends on Foundational. It is the MVP, and it delivers the engines and the
  worker wiring that every later e2e test uses.
- **US2 (Phase 4)** and **US3 (Phase 5)**: depend on US1. Both extend `schedule.ts`,
  `execute-run.ts` and their tests, so do them one after the other (US2, then US3), not in
  parallel.
- **US4 (Phase 6)**: depends on US1. Its domain part (T073, T079) needs US2's failure matrix
  (T062). Its e2e tests need US2 (retries after a stall) and US3 (repairing a recurring schedule).
- **US5 (Phase 7)**: depends on US1. It is independent of US2–US4 and can run in parallel with
  them after US1.
- **US6 (Phase 8)**: depends on US1. T094/T096 also cover the periodic jobs from US4 (T082,
  T083), so do it after US4.
- **Polish (Phase 9)**: after every story.

### User story dependencies

```text
Setup ─► Foundational ─► US1 (MVP) ─┬─► US2 ─► US3 ─► US4 ─► US6 ─► Polish
                                    └─► US5 ───────────────────────►┘
```

### Within each phase

- Test tasks come first and must fail before their implementation task starts.
- Domain comes before application, application before infrastructure adapters, and adapters
  before composition roots.
- The approval tasks (T026, T092) need the user's answer before any edit.
- Commit after each task or small group, with Conventional Commits, and only when the user asks.

### Parallel opportunities

- **Phase 2**: T004, T006, T007, T008, T009, T010 and T011 (separate files). Then T016, T017, T020,
  T022, T023, T024 and T025. Then T031 and T033.
- **US1**: T035–T041 (all tests and harness, separate files). Then T044, T048 and T050. The two
  engines (T048/T049 and T050–T052) can be built in parallel.
- **US3**: T065–T068.
- **US4**: T071–T076. Then T077 and T078 in parallel.
- **US5**: T087–T090, and the whole phase alongside US2–US4.
- **US6**: T094, T095 and T097.
- **Polish**: T098 and T099.

---

## Parallel example: User Story 1

```bash
# Tests and harness first (all separate files):
Task: "T035 beginAttempt/finishAttempt decision tables in packages/domain/src/schedules/schedule-execution.unit.test.ts"
Task: "T036 timeout race tests in packages/application/src/use-cases/execution/run-executor-with-timeout.unit.test.ts"
Task: "T037 stub executor and registry tests in packages/application/src/execution/"
Task: "T038 TaskExecutor contract suite in packages/application/src/testing/task-executor.contract.ts"
Task: "T039 ExecuteRun US1 tests in packages/application/src/use-cases/execution/execute-run.unit.test.ts"
Task: "T040 engine contract suite in packages/application/src/testing/scheduler-engine.contract.ts"
Task: "T041 worker e2e harness in apps/worker/test/support/worker-harness.ts"

# Then the two engines side by side:
Task: "T048 + T049 DbPollingScheduler and its contract run"
Task: "T050 + T051 + T052 BullMqScheduler, its connections and its contract run"
```

## Parallel example: User Story 4

```bash
Task: "T071 ExecutionQueries port"
Task: "T072 ExecutionQueries contract suite"
Task: "T074 RecoverStalledRuns unit tests"
Task: "T075 ResyncScheduler unit tests"
Task: "T076 periodic-job unit tests"
# then
Task: "T077 InMemoryExecutionQueries"   # and
Task: "T078 PrismaExecutionQueries"
```

---

## Implementation strategy

### MVP first (User Story 1)

1. Phase 1, Setup: the branch, bullmq, and the API spike.
2. Phase 2, Foundational: every 002 test must stay green at T034.
3. Phase 3, US1: one-off runs execute on time and once, on both engines, through the api.
4. **Stop and validate**: run T042, the engine contract suites (T049, T051) and quickstart
   scenario A.

### Incremental delivery

1. US1 → runs execute (MVP).
2. US2 → failures retry and give up.
3. US3 → recurring schedules, overlap and misfire. All P1 stories are now done.
4. US5 (can run in parallel with 2–4) → readiness, timing and docs.
5. US4 → crash, restart and switch safety.
6. US6 → clean shutdown.
7. Polish → architecture doc, logging audit, DoD, and the quickstart on the full stack.

### Notes

- If the code shows that the spec or plan is wrong, stop, propose the change, update the spec
  artifacts, then continue (CLAUDE.md).
- `0000_baseline` and `0001_schedules` are never edited. All schema changes go in
  `0002_execution`.
- No test is weakened to get green. A failing 002 test after a foundational change means the
  change broke 002 behaviour.
- Tick each task (`- [x]`) as it is completed.
