# Implementation Plan: Schedule API

**Branch**: `002-schedule-api` | **Date**: 2026-12-04 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/002-schedule-api/spec.md`

## Summary

Callers can put work on the schedule and manage it, but nothing executes yet. The feature
delivers:

- **Creation**:
  - one-off and cron schedules through create (`201`) and idempotent push (`202`);
  - per-type payload validation that reports every violation at once;
  - time and cron checks through `Clock` and a new `CronCalculator` port;
  - a schedule plus its first `pending` run inserted atomically, then handed to a new
    `SchedulerPort` (producer half) after commit.
- **Hand-off adapter**: until 003, the api uses a `LogOnlyScheduler`. PostgreSQL holds every
  run, so 003's resync picks them up.
- **Idempotency**:
  - the key is looked up *before* parsing and time checks;
  - a fingerprint of the canonical raw request decides replay (`200`) or conflict (`409`);
  - `UNIQUE(idempotency_key)` resolves races.
- **Queries**: list (filters, sort, paging), detail with the 5 latest runs, and runs with
  attempts. `nextRunAt` and `lastRun` are derived in SQL, not stored.
- **Lifecycle**: pause, resume and cancel per the 2026-12-04 clarification. Pause holds runs.
  Resume re-hands-off, or, for a late cron run, cancels it (`PAUSED`) and creates the next
  occurrence. Writes use optimistic versions, and a lost race gets one bounded re-decision.

All decisions are in [research.md](./research.md) (R1–R16).

## Technical Context

**Language/Version**: TypeScript 6.0 (strict) on Node.js 22 LTS; ESM everywhere (unchanged
from 001).

**Primary Dependencies**: the 001 stack (NestJS 12, Prisma 7 with `@prisma/adapter-pg`, zod v4,
Pino, `@nestjs/swagger`). New: `cron-parser` in `packages/infrastructure` (research R4).

**Storage**: PostgreSQL 17. New migration `0001_schedules` with the tables `schedules`,
`task_runs` and `run_attempts`, plus enums, CHECK constraints and indexes
([data-model.md §3](./data-model.md#3-persistence-packagesinfrastructure-migration-0001_schedules)).
Redis is not used by this feature.

**Testing**: the Vitest projects from 001.
- Domain and use-case unit tests with `FakeClock`, `StubCronCalculator`, `RecordingScheduler`
  and in-memory repositories.
- Contract suites for `ScheduleRepository`, `ScheduleQueries`, `CronCalculator` and
  `SchedulerPort` (producer).
- Integration tests on Testcontainers Postgres, including the 10k-row performance check.
- Supertest e2e for every endpoint and error code.

**Target Platform**: Linux containers via Docker Compose (unchanged).

**Project Type**: web application (monorepo: api, worker, web, layer packages).

**Performance Goals**:
- a filtered and sorted page of ≤ 100 schedules out of 10,000 in < 1 s (SC-005);
- create and push answer within one transaction plus one hand-off call.

**Constraints**:
- JSON body ≤ 1 MB (001), and an email body ≤ 100 KB;
- no new runtime dependency in `domain` or `application`;
- payloads are never logged;
- the hand-off never fails a request.

**Scale/Scope**:
- 8 endpoints, 8 use cases, 5 new ports (counting the read-side `ScheduleQueries`), 3 tables,
  7 config variables, 6 new error codes;
- single-node demo deployment.

No NEEDS CLARIFICATION items remain. The spec's only open question (pause/resume) was
clarified on 2026-12-04, and every technical unknown is resolved in research.md.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | How this plan complies | Pre | Post |
|---|---|---|---|---|
| I | Clean Architecture | Entities, value objects, payload invariants and `canonicalJson` are in `domain` (pure TS, no clock: `now` is passed in). Use cases and ports are in `application` (depends on domain only; no contracts import; the deferred `parseDraft` thunk is a plain function type). Prisma, `cron-parser` and `node:crypto` are only in `infrastructure`. HTTP schemas are in `contracts` (zod only; the timezone check uses the built-in `Intl`). Prisma models are mapped in `infrastructure` mappers. `lint:arch` is unchanged and must stay green. | ✅ | ✅ |
| II | Ports and Adapters | New ports `ScheduleRepository`, `ScheduleQueries`, `SchedulerPort`, `CronCalculator` and `Hasher`, each with a DI token; adapters in infrastructure. Eight plain use-case classes wired by `useFactory`. Entities expose `pause`, `resume`, `cancel` and `TaskRun.cancel`/`dueNow`; invalid transitions throw `InvalidStateTransitionError`. Controllers parse with contracts schemas, map, call one use case and present; the replay-before-validate ordering lives in the use case (R3). | ✅ | ✅ |
| III | PostgreSQL Is the Source of Truth | All state is in PostgreSQL. `UNIQUE(idempotency_key)` and `UNIQUE(schedule_id, scheduled_at)` exist. Every guarding write is conditional: the schedule `version` and the open-run status (R6). The hand-off happens after commit, and a failed hand-off leaves a recoverable `pending` run. No derived state is stored (R7). The CAS before a run starts is 003. | ✅ | ✅ |
| IV | Interchangeable Engines | Only the producer half of `SchedulerPort` exists. Its obligations (including replace-on-re-hand-off) are written as a contract that 003's engine suite must include ([contracts/scheduler-port.md](./contracts/scheduler-port.md)). No engine-native policy is used. Both `SCHEDULER_ENGINE` values use `LogOnlyScheduler` in 002, so the two-engine suite is vacuous until 003. | ✅ (n/a) | ✅ (n/a) |
| V | Test-First Where It Matters | Domain unit tests cover all 12 action × status pairs and payload invariants. Use-case unit tests use in-memory fakes and `FakeClock`, with no randomness used. Contract suites run against every implementation of the 4 multi-implementation ports (R14). e2e covers create, push ×N (with concurrency), cancel/pause/resume, and invalid transitions. Tests are written first for domain and application. | ✅ | ✅ |
| VI | Observability and Error Discipline | The origin correlation id is stored and passed in every hand-off. New structured events carry `scheduleId`/`runId` ([contracts/logging.md](./contracts/logging.md)). Run records also carry `attempt` and `engine` (the configured `SCHEDULER_ENGINE`, passed in as an option). Six new codes go through the single envelope and filter map (R10). Application-level signals never leak as 4xx. Attempt timing fields are 003. | ✅ | ✅ |
| VII | Safety | Payloads are validated per type before persistence (contracts in full, domain invariants). The path grammar refuses absolute paths, traversal, drive and UNC prefixes. Existence and symlinks are checked in 004 inside `FILES_BASE_DIR`. Payloads are not logged. New config is validated at startup and documented in `.env.example`. No email is sent. | ✅ | ✅ |
| VIII | Simplicity | One new dependency (`cron-parser`, already named in the architecture doc). No `UnitOfWork` port, no denormalized columns, no DB view, no consumer half of the scheduler. `run_attempts` is created now because FR-027 reads it (R13). Every new endpoint, table and variable is listed with its reason in research.md. `domain`/`application` keep zero runtime dependencies. | ✅ | ✅ |
| IX | Frontend Discipline | No web code changes. Contracts schemas are designed for reuse by 005's forms (`createScheduleRequestSchemas`, `DEFAULT_SCHEDULE_LIMITS`). | ✅ (n/a) | ✅ (n/a) |
| — | Tech & Ops constraints | The stack is unchanged apart from `cron-parser`. Compose stays healthy with either engine (the quickstart checks both). The migration is append-only. OpenAPI covers all 8 operations. README and Bruno collection are updated (R15). | ✅ | ✅ |
| — | Workflow gates | A layer is stated for every unit (Project Structure below). Then `/speckit-tasks` and `/speckit-analyze`. | ✅ | ✅ |

**Result**: PASS (pre-research) and PASS (post-design). No violations, so Complexity Tracking
is empty.

### Notes

- **Reference-doc deviations** (CLAUDE.md: say why) are listed in
  [research.md R16](./research.md#r16-reference-doc-deviations-claudemd-say-why). They cover:
  - pause/resume semantics, from the spec clarification;
  - the `scheduleRun` replace semantics;
  - the `INVALID_STATE_TRANSITION` details shape;
  - the `Idempotent-Replayed: false` header on first creation;
  - the explicit `sort` values;
  - the fingerprint definition;
  - `UnitOfWork` deferred and `Hasher`/`ScheduleQueries` added.

  `docs/architecture.md` §4, §6 and §7 and `docs/api-contract.md` are updated alongside this
  plan.
- **Spec precision**: FR-025's "last run … other than the upcoming one" is implemented as
  "the latest run whose status is neither `pending` nor `retrying`" (data-model §2.3). It is
  the same set in 002 and the well-defined one from 003 on.
- **Branch**: work is on `main`. Create `002-schedule-api` before the first commit (CLAUDE.md).

## Project Structure

### Documentation (this feature)

```text
specs/002-schedule-api/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R16 + dependency table
├── data-model.md        # Phase 1: entities, ports, read models, tables
├── quickstart.md        # Phase 1: validation guide
├── contracts/
│   ├── http-api.openapi.yaml   # 8 schedule operations, schemas, error codes
│   ├── task-payloads.md        # per-type rules; contracts (C) vs domain (D)
│   ├── scheduler-port.md       # producer-half obligations P1–P6 (carried into 003)
│   ├── configuration.md        # 7 new api variables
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
    src/schedules/task-type.ts               # TaskType, isTaskType
    src/schedules/timing.ts                  # Timing VO (once | cron, 5-field check)
    src/schedules/idempotency.ts             # IdempotencyKey, SourceName, RequestFingerprint
    src/schedules/execution-settings.ts
    src/schedules/payloads/                  # TaskPayload.of + per-type invariants, path grammar, placeholder grammar
    src/schedules/schedule.ts                # Schedule aggregate: create, pause, resume, cancel → ScheduleChange
    src/schedules/task-run.ts                # TaskRun: plan, cancel, dueNow
    src/schedules/run-attempt.ts             # RunAttempt (read-only type)
    src/schedules/errors.ts                  # the 7 domain errors (data-model §1.5)
    src/shared/canonical-json.ts             # canonicalJson
    src/index.ts                             # exports
    src/**/*.unit.test.ts
  application/                    # LAYER: application (depends on domain only)
    src/ports/schedule-repository.ts         # + IdempotencyKeyTakenError, ConcurrentModificationError
    src/ports/schedule-queries.ts
    src/ports/scheduler.ts                   # SchedulerPort (producer half), ScheduledDelivery
    src/ports/cron-calculator.ts
    src/ports/hasher.ts
    src/read-models/schedule-views.ts        # ScheduleSummary, ScheduleDetail, RunSummary, RunView, Page
    src/use-cases/schedules/submit-schedule.ts   # shared core of Create/Push (lookup → parse → validate → insert → hand off)
    src/use-cases/schedules/create-schedule.ts
    src/use-cases/schedules/push-schedule.ts
    src/use-cases/schedules/list-schedules.ts
    src/use-cases/schedules/get-schedule.ts
    src/use-cases/schedules/list-runs.ts
    src/use-cases/schedules/lifecycle.ts     # shared load → decide → save (retry once) → hand off/withdraw
    src/use-cases/schedules/pause-schedule.ts
    src/use-cases/schedules/resume-schedule.ts
    src/use-cases/schedules/cancel-schedule.ts
    src/use-cases/schedules/schedule-defaults.ts
    src/use-cases/schedules/schedule-draft.ts    # ScheduleDraft (data-model §2.2), built by the api parser
    src/testing/in-memory-schedule-store.ts  # InMemoryScheduleRepository + InMemoryScheduleQueries over one store
    src/testing/recording-scheduler.ts
    src/testing/stub-cron-calculator.ts
    src/testing/schedule-repository.contract.ts
    src/testing/schedule-queries.contract.ts
    src/testing/scheduler-producer.contract.ts
    src/testing/cron-calculator.contract.ts
    src/index.ts, src/testing/index.ts       # exports
    src/**/*.unit.test.ts, *.contract.test.ts
  infrastructure/                 # LAYER: infrastructure (adapters)
    prisma/schema.prisma                     # + Schedule, TaskRun, RunAttempt models and enums
    prisma/migrations/0001_schedules/migration.sql   # generated + hand-added CHECKs
    src/persistence/prisma/schedule.mapper.ts
    src/persistence/prisma/task-run.mapper.ts
    src/persistence/prisma/prisma-schedule-repository.ts
    src/persistence/prisma/prisma-schedule-queries.ts   # $queryRaw with LATERAL; whitelisted ORDER BY
    src/scheduling/log-only-scheduler.ts     # SchedulerPort for 002
    src/time/cron-parser-calculator.ts       # CronCalculator via cron-parser
    src/crypto/sha256-hasher.ts              # Hasher via node:crypto
    src/config/schema.ts                     # + 7 api variables
    src/index.ts
    src/**/*.unit.test.ts, *.contract.test.ts, *.int.test.ts   # Prisma suites, migration, constraints
    src/persistence/prisma/prisma-schedule-queries.perf.int.test.ts   # SC-005 at query level, 10k rows
  contracts/                      # LEAF: HTTP schemas (zod only)
    src/schedules/enums.ts                   # TaskType, ScheduleStatus, RunStatus, CancelReason, AttemptOutcome
    src/schedules/payloads.ts                # per-type payload schemas
    src/schedules/requests.ts                # createScheduleRequestSchemas(limits), DEFAULT_SCHEDULE_LIMITS, key/source, list query, id param
    src/schedules/responses.ts               # ScheduleSummary, ScheduleDetail, RunView, Page schemas
    src/schedules/headers.ts                 # IDEMPOTENCY_KEY_HEADER, IDEMPOTENT_REPLAYED_HEADER
    src/errors.ts                            # ErrorCode + 6 codes
    src/index.ts
    src/**/*.unit.test.ts                    # focused per-type cases

apps/
  api/                            # COMPOSITION ROOT (NestJS HTTP)
    src/composition/persistence.module.ts    # @Global PRISMA_CLIENT, moved from health.module.ts so health and schedules share one client
    src/composition/health.module.ts         # changed: injects PRISMA_CLIENT instead of creating it
    src/composition/scheduling.module.ts     # SCHEDULER → LogOnlyScheduler; CRON_CALCULATOR; HASHER
    src/composition/schedules.module.ts      # repositories, queries, ScheduleDefaults, 8 use cases via useFactory, request schemas
    src/schedules/schedules.controller.ts    # 8 routes under `${API_PREFIX}/schedules`
    src/schedules/schedule-request.parser.ts # type pre-check (UNSUPPORTED_TASK_TYPE) + schema parse → ScheduleDraft
    src/schedules/presenters.ts              # read models → contracts response types
    src/schedules/invalid-payloads.fixture.ts    # shared catalogue (SC-002), run against contracts AND domain
    src/schedules/payload-catalogue.unit.test.ts # the only place allowed to import both (lint:arch)
    src/http/domain-error-status.ts          # + 7 entries
    src/http/openapi-schemas.ts              # + schedule components
    src/app.module.ts                        # imports SchedulingModule, SchedulesModule
    src/**/*.unit.test.ts
    test/schedules-create.e2e.test.ts        # US1
    test/push-idempotency.e2e.test.ts        # US2, SC-001
    test/schedules-query.e2e.test.ts         # US3
    test/schedules-lifecycle.e2e.test.ts     # US4, SC-004
    test/handoff-failure.e2e.test.ts         # SC-007
    test/schedules-list-perf.e2e.test.ts     # SC-005 over HTTP
    test/support/create-test-app.ts          # extended: override SCHEDULER provider
    test/support/postgres.ts                 # Testcontainers Postgres + migrate deploy for the schedule e2e tests
  worker/                         # unchanged
  web/                            # unchanged (recompiles against contracts)

api-collection/
  schedules/*.bru                            # create, push, push-replay, list, detail, runs, pause, resume, cancel
  errors/*.bru                               # + validation, unsupported-type, bad-cron, in-past, conflict, not-found, invalid-transition

.env.example                                 # + 7 variables
README.md                                    # + "Schedules API" section
docs/architecture.md, docs/api-contract.md   # deviations from research R16
```

**Structure Decision**: this is the existing monorepo layout from 001. Schedule code is
grouped by feature folder (`schedules/`) inside each layer package, so later features (003
execution, 004 task handlers) add sibling folders without restructuring. No new package is
added.

## Phase outputs

- **Phase 0**: [research.md](./research.md). All unknowns resolved (R1–R16), with the
  dependency table.
- **Phase 1**:
  - [data-model.md](./data-model.md);
  - [contracts/](./contracts/): OpenAPI subset, task payloads, scheduler port,
    configuration, logging;
  - [quickstart.md](./quickstart.md).
- **Agent context**: no Spec Kit agent-context script is installed. CLAUDE.md's "Commands"
  section is unchanged: no new root scripts.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations. This section is intentionally empty.
