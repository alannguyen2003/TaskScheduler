# Implementation Plan: Scheduler Engine

**Branch**: `003-scheduler-engine` | **Date**: 2026-12-04 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/003-scheduler-engine/spec.md`

## Summary

Runs created by 002 now execute. The feature delivers:

- **Two engines behind one port**:
  - `BullMqScheduler` (bullmq 6) and `DbPollingScheduler` (a new `scheduler_jobs` table with
    `FOR UPDATE SKIP LOCKED` leases);
  - both implement 002's producer `SchedulerPort` and a new consumer interface,
    `SchedulerEngine` (`start`, `stop`, `check`);
  - `SCHEDULER_ENGINE` selects one for both the api (producer) and the worker (consumer);
  - one shared contract suite (E1–E13, plus 002's P1–P6) runs against both.
- **Execution in the core**:
  - `ExecuteRun` is the delivery handler: load the schedule aggregate (now with its `running`
    runs), decide in the domain, save behind the schedule version, then hand off;
  - `beginAttempt` handles eligibility, stale deliveries, overlap (a new occurrence is skipped,
    a retry is postponed), misfire, and claim plus next-occurrence materialisation;
  - the stub executor runs under a `Clock`-based timeout;
  - `finishAttempt` handles success and retry with equal-jitter backoff, failure, held retries
    (paused), cancelled-after-failure, and `paused → completed`.
- **Recovery**: `RecoverStalledRuns` (timeout + grace) and `ResyncScheduler` (a lookahead
  hand-off of `pending`/`retrying` runs, plus repair of missing cron occurrences). Both run at
  startup and periodically.
- **Operations**: worker graceful shutdown drains in-flight attempts up to
  `SHUTDOWN_GRACE_MS` (30 s for the worker). Readiness uses the engine's own `check`. The
  logs trace each run from the api request through every attempt.

All decisions are in [research.md](./research.md) (R1–R20).

## Technical Context

**Language/Version**: TypeScript 6.0 (strict) on Node.js 22 LTS, ESM (unchanged).

**Primary Dependencies**: the 001/002 stack (NestJS 12, Prisma 7 + pg adapter, zod v4, Pino,
ioredis 6, cron-parser). New: **bullmq ^6.7** in `packages/infrastructure` (research R11; ioredis
≥ 5 is its optional peer).

**Storage**: PostgreSQL 17. New migration `0002_execution`:
- table `scheduler_jobs`;
- two partial unique indexes on `task_runs`: one `running` and one `pending` per schedule.

Redis 7 holds the BullMQ queue (rebuildable state only).

**Testing**: the Vitest projects from 001.
- Domain and use-case unit tests with `FakeClock`, `SeededRandom`, `ScriptedExecutor`,
  `RecordingScheduler` and the in-memory store.
- In-memory contract suites.
- Integration tests on Testcontainers Redis and Postgres for both engines (the engine contract
  suite) and the Prisma adapters.
- Worker e2e tests for both engines.

**Target Platform**: Linux containers via Docker Compose (unchanged services).

**Project Type**: web application (monorepo: api, worker, web, layer packages).

**Performance Goals**:
- 95% of attempts start within 2 s of their due time and 100% within 5 s, under normal load,
  with either engine (SC-001);
- stalled recovery within timeout + grace + one interval (SC-006);
- an engine switch recovers all due work within one resync interval (SC-003).

**Constraints**:
- no engine-native retry, repeat or cron features (Constitution IV);
- engine state is rebuildable (Constitution III);
- no new dependency in `domain`/`application`;
- payloads and results are never logged;
- no HTTP contract change (FR-042).

**Scale/Scope**:
- 3 use cases;
- 5 new ports or port extensions;
- 2 engine adapters, 1 table, 2 partial indexes;
- 9 worker variables plus 1 changed default;
- about 25 log events;
- single-node demo deployment, with up to a few workers.

No NEEDS CLARIFICATION items remain. The spec's 5 clarifications (2026-12-04) are applied, and
every technical unknown is resolved in research.md. The one item still to verify is BullMQ 6's
job-API details (R11), which is the first BullMQ task (a spike).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | How this plan complies | Pre | Post |
|---|---|---|---|---|
| I | Clean Architecture | Run and attempt state machines, `beginAttempt`/`finishAttempt`/`recoverStalled`/`ensureNextOccurrence`, backoff and `TaskError` are in `domain` (pure; `now`, ids, the random value and the next cron time are passed in). Use cases, ports, the stub executor and test doubles are in `application`. BullMQ, SQL and `Math.random` are only in `infrastructure`. Engine choice is made in the composition roots. `contracts` is unchanged. `lint:arch` is unchanged and must stay green. | ✅ | ✅ |
| II | Ports and Adapters | New ports: `SchedulerEngine`, `ExecutionQueries`, `TaskExecutor`/`TaskExecutorRegistry`, `Random`. `ScheduleRepository` is extended (`findByRunId`, attempts). Each port has a DI token. The three use cases are plain classes wired by `useFactory`. Entities expose behaviour (`run.start`, `run.scheduleRetry`, `schedule.beginAttempt`), and invalid transitions throw `InvalidStateTransitionError`. No controller changes. | ✅ | ✅ |
| III | PostgreSQL Is the Source of Truth | All run, attempt and schedule state is in PostgreSQL. Engines hold only rebuildable deliveries (`scheduler_jobs`, BullMQ keys), and resync rebuilds them (R10). The claim is a compare-and-set on the schedule version, with run writes conditional on the run version (R3). Partial unique indexes back "one running" and "one pending" per schedule. A duplicate or stale delivery is a no-op (`beginAttempt` rules 1–4). | ✅ | ✅ |
| IV | Interchangeable Engines | Both engines implement `SchedulerEngine` and pass one suite (E1–E13 + P1–P6) in two test files. Retry, backoff, timeout, cron next-fire, misfire and overlap live in domain/application. BullMQ uses `attempts: 1`, no repeatable jobs or job schedulers, and no BullMQ backoff. Redelivery after a rejected handler is a manual `moveToDelayed`, the same rule as the DB engine (R2). | ✅ | ✅ |
| V | Test-First Where It Matters | Domain decision tables, use-case tests with `FakeClock` and `SeededRandom`, contract suites for every multi-implementation port (engines, `ExecutionQueries`, repository, `Random`, `TaskExecutor`), and worker e2e for both engines: create → run → success for each of the four task types (stub executor), retry → failed, two workers without duplicates, restart/switch, shutdown (R18). Tests are written first for domain and application. | ✅ | ✅ |
| VI | Observability and Error Discipline | Each attempt gets a correlation id, and each delivery is handled in its scope. Records carry `originCorrelationId`, `scheduleId`, `runId`, `attempt`, `engine` and `event` ([contracts/logging.md](./contracts/logging.md)); `scheduleId` is written as `null` where it cannot be known (an unknown run, an engine-level redelivery). `dueAt` is the constitution's `scheduledAt` (data-model §1.5). Every attempt stores `dueAt`, `startedAt`, `finishedAt` and `lagMs`. Executor errors are classified retryable or permanent. No executor, engine or database error crashes the worker (handler wrapper, engine error events, periodic-job guards). | ✅ | ✅ |
| VII | Safety | New config is validated at startup and listed in `.env.example`. No file or mail access (stub only). Results and payloads are not logged. No secrets are added. | ✅ | ✅ |
| VIII | Simplicity | One new dependency (bullmq, mandated). One new table (DB engine, required by the spec). No `UnitOfWork`: execution reuses the 002 aggregate and save. No lease renewal, no `LISTEN/NOTIFY`, no overlap setting. Redelivery delay is a constant. Reasons are stated in research.md. | ✅ | ✅ |
| IX | Frontend Discipline | No web code changes. The run and attempt views already exist (002). | ✅ (n/a) | ✅ (n/a) |
| — | Tech & Ops constraints | The stack is unchanged apart from bullmq, which the constitution already names. Compose stays healthy with either engine. The worker `stop_grace_period` is 40 s. The migration is append-only. `/ready` checks the active engine through `SchedulerEngine.check`. No endpoint change, so OpenAPI is unchanged. The README gains an "Execution and engines" section. | ✅ | ✅ |
| — | Workflow gates | A layer is stated for every unit (Project Structure below). Then `/speckit-tasks` and `/speckit-analyze`. | ✅ | ✅ |

**Result**: PASS (pre-research) and PASS (post-design). No violations, so Complexity Tracking
is empty.

### Notes

- **Reference-doc deviations** are listed in
  [research.md R20](./research.md#r20-reference-doc-deviations-claudemd-say-why).
  `docs/architecture.md` §3, §4, §6, §7 and §8 are updated by a task.
- **Changes to 002 code** (behaviour-preserving for 002's own scenarios):
  - `Schedule.rehydrate` keeps `running` runs, and lifecycle methods still act on open runs
    only;
  - `ScheduleRepository.save` guards run writes by run version instead of by "still open";
  - lifecycle `ROUNDS` goes from 2 to 3;
  - `handOff`/`withdraw` move to `use-cases/shared/`.
- **Needs your approval during tasks** (CLAUDE.md: ask before deleting or rewriting tests):
  1. 002's repository contract case "skips a run that is no longer open and reports it",
     and its harness helper `forceRunStatus`, are rewritten to the version-guard rule (R3).
     Every 002 scenario keeps its outcome.
  2. `LogOnlyScheduler` and its contract test become unused. The plan proposes deleting both.
     Without approval they stay.
- **FR-043** (next run time = earliest due among `pending` and `retrying`) is already how
  002's `next_run_at` SQL works (earliest `next_attempt_at` of the open runs). This feature
  adds the test for two open runs and changes no query.
- **Branch**: `003-scheduler-engine` does not exist yet (the working tree is on `main`). Creating it is the first task.

## Project Structure

### Documentation (this feature)

```text
specs/003-scheduler-engine/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R20 + dependency table
├── data-model.md        # Phase 1: state machines, aggregate decisions, ports, tables, invariants
├── quickstart.md        # Phase 1: validation guide
├── contracts/
│   ├── scheduler-engine.md     # SchedulerEngine obligations E1–E13 + harness
│   ├── task-executor.md        # executor port, stub, scripted test double
│   ├── configuration.md        # 9 worker variables + SHUTDOWN_GRACE_MS default
│   └── logging.md              # new log events
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks; not created here)
```

### Source Code (repository root)

Each entry is annotated with its **package/layer** (Constitution workflow gate). Only new or
changed files are listed.

```text
packages/
  domain/                         # LAYER: domain (pure TS, zero deps)
    src/schedules/task-run.ts                # + start, succeed, scheduleRetry, fail, postpone; isRunning, isLive
    src/schedules/schedule.ts                # live runs; + beginAttempt, finishAttempt, recoverStalled, ensureNextOccurrence; paused→completed
    src/schedules/run-attempt.ts             # + AttemptRecord (id, runId); AttemptRecord.start / finish
    src/schedules/errors.ts                  # LifecycleAction gains the run transitions
    src/execution/execution-policy.ts        # ExecutionPolicy, NextOccurrence, decision types
    src/execution/retry-policy.ts            # backoffDelayMs
    src/execution/task-error.ts              # TaskError, RUN_ERROR_CODES
    src/index.ts                             # exports
    src/**/*.unit.test.ts                    # task-run, schedule-execution (decision tables), retry-policy
  application/                    # LAYER: application (depends on domain only)
    src/ports/scheduler.ts                   # + SchedulerEngine, DeliveryHandler, EngineName re-export
    src/ports/schedule-repository.ts         # + findByRunId; save writes attempts; run version guard
    src/ports/execution-queries.ts           # new
    src/ports/task-executor.ts               # new: TaskExecutor, TaskExecutorRegistry, ExecutionContext
    src/ports/random.ts                      # new
    src/execution/stub-task-executor.ts      # production stub (FR-031)
    src/execution/map-task-executor-registry.ts
    src/use-cases/shared/handoff.ts          # moved from use-cases/schedules/handoff.ts
    src/use-cases/shared/save-with-retry.ts  # R3 re-decision loop
    src/use-cases/execution/execute-run.ts
    src/use-cases/execution/run-executor-with-timeout.ts   # R5 race (Clock.delay + AbortController)
    src/use-cases/execution/recover-stalled-runs.ts
    src/use-cases/execution/resync-scheduler.ts
    src/use-cases/schedules/lifecycle.ts     # ROUNDS 2 → 3; imports shared handoff
    src/testing/scripted-executor.ts
    src/testing/seeded-random.ts
    src/testing/in-memory-schedule-store.ts  # live runs, attempts, findByRunId, version guard, beforeSave hook
    src/testing/in-memory-execution-queries.ts
    src/testing/execution-builders.ts
    src/testing/scheduler-engine.contract.ts       # E1–E13 (+ calls the producer contract)
    src/testing/task-executor.contract.ts          # X1, X2, X4, X5; run against StubTaskExecutor + ScriptedExecutor
    src/testing/random.contract.ts                 # values in [0, 1); run against SeededRandom + MathRandom
    src/testing/execution-queries.contract.ts
    src/testing/schedule-repository.contract.ts    # extended
    src/index.ts, src/testing/index.ts
    src/**/*.unit.test.ts, *.contract.test.ts
  infrastructure/                 # LAYER: infrastructure (adapters)
    prisma/schema.prisma                     # + SchedulerJob model
    prisma/migrations/0002_execution/migration.sql   # table + hand-added partial unique indexes
    src/scheduling/bullmq/bullmq-scheduler.ts
    src/scheduling/bullmq/bullmq-connections.ts      # ioredis clients for Queue / Worker (R11)
    src/scheduling/bullmq/bullmq-api.int.test.ts     # R11 spike, kept: pins the BullMQ 6.7 job API we rely on
    src/scheduling/bullmq/bullmq-scheduler.int.test.ts      # engine + producer contract (Redis container)
    src/scheduling/db-polling/db-polling-scheduler.ts
    src/scheduling/db-polling/db-polling-scheduler.int.test.ts  # engine + producer contract (Postgres container)
    src/scheduling/engine-timing.int.test.ts         # SC-001 sample, both engines
    src/persistence/prisma/prisma-schedule-repository.ts   # live runs, attempts, run version guard, findByRunId
    src/persistence/prisma/prisma-execution-queries.ts     # new
    src/persistence/prisma/run-attempt.mapper.ts           # new (also used by prisma-schedule-queries.ts)
    src/persistence/prisma/*.int.test.ts                   # repository + execution-queries contracts, migration 0002
    src/random/math-random.ts
    src/random/math-random.contract.test.ts          # runs describeRandomContract
    src/config/schema.ts                     # + 9 worker variables; worker SHUTDOWN_GRACE_MS default 30000
    src/index.ts

apps/
  api/                            # COMPOSITION ROOT (NestJS HTTP)
    src/composition/scheduling.module.ts     # SCHEDULER → engine by SCHEDULER_ENGINE (producer use only)
    src/composition/health.module.ts         # engine indicator → SchedulerEngine.check
    test/readiness-engine.e2e.test.ts        # FR-035
    test/next-run-time.e2e.test.ts           # FR-043
    test/engine-handoff.e2e.test.ts          # FR-005: create / pause / resume reach the real engine, both engines
  worker/                         # COMPOSITION ROOT (Nest application context)
    src/composition/persistence.module.ts    # @Global PRISMA_CLIENT (moved out of health.module.ts, as in the api)
    src/composition/health.module.ts         # engine indicator → SchedulerEngine.check
    src/composition/scheduling.module.ts     # SCHEDULER_ENGINE (BullMQ | DB), CRON_CALCULATOR, RANDOM
    src/composition/execution.module.ts      # repository, queries, executor registry (stubs), 3 use cases, ExecutionPolicy
    src/lifecycle/periodic-job.ts            # clock-driven loop; one pass at a time; errors logged, never thrown
    src/bootstrap.ts                         # start engine(ExecuteRun) → startup resync (background) → periodic jobs; shutdown order R13
    src/worker.module.ts
    test/support/worker-harness.ts           # in-process worker on Testcontainers, engine and executor overridable
    test/execution-flows.e2e.test.ts         # both engines: success, retry → failed, timeout
    test/two-workers.e2e.test.ts             # SC-002, both engines
    test/resync-restart.e2e.test.ts          # SC-003: restart, engine switch, lost engine state
    test/stall-recovery.e2e.test.ts          # crash mid-attempt → RUN_STALLED → retry
    test/worker-shutdown.e2e.test.ts         # SC-010
    test/outage.e2e.test.ts                  # FR-036: Postgres / Redis outage, worker stays up and resumes

docker-compose.yml                           # worker stop_grace_period 40s
.env.example                                 # + 9 variables
README.md                                    # + "Execution and engines" (switching, tests per engine)
docs/architecture.md                         # deviations from research R20
```

**Structure Decision**: this is the existing monorepo layout. Execution code goes in new
`execution/` folders next to 002's `schedules/` folders in `domain` and `application`, plus a
`use-cases/shared/` folder for the hand-off helpers both now use. Engines go under
`infrastructure/src/scheduling/<engine>/`. No new package is added.

## Phase outputs

- **Phase 0**: [research.md](./research.md). All unknowns resolved (R1–R20), with the
  dependency table.
- **Phase 1**:
  - [data-model.md](./data-model.md);
  - [contracts/](./contracts/): scheduler engine, task executor, configuration, logging;
  - [quickstart.md](./quickstart.md).
- **Agent context**: no Spec Kit agent-context script is installed. CLAUDE.md's "Commands"
  section is unchanged: no new root scripts.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations. This section is intentionally empty.
