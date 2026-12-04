---

description: "Task list for 002-schedule-api"
---

# Tasks: Schedule API

**Input**: Design documents from `specs/002-schedule-api/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R16), data-model.md, contracts/, quickstart.md

**Tests**: Required. Constitution V (test-first for domain and application) and research R14
define the test levels. In each implementation task that names a `*.test.ts` file, write the
failing test first, then the code. Story-level e2e tests come first in each story phase and fail
until the story is done.

**Organization**: Tasks are grouped by user story so each story can be built and tested on its
own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel with the other [P] tasks of its phase once the dependencies it names in "(depends on …)" are done. It never shares a file with another task that is open at the same time
- **[Story]**: The user story the task belongs to (US1–US4)
- Every task names its exact file paths. The layer of each path is in plan.md "Source Code".

## Conventions used by every task

- Test file suffixes pick the Vitest project: `*.unit.test.ts`, `*.contract.test.ts` (no I/O),
  `*.int.test.ts` (Testcontainers), `apps/api/test/**/*.e2e.test.ts`.
- Reusable contract suites in `@sta/application/testing` import nothing from vitest. They take a
  `TestApi` parameter (see `packages/application/src/testing/test-api.ts`).
- `domain` and `application` never read the clock or `process`. Time comes from `Clock`
  (`FakeClock` in tests), and every timestamp is written from the use case's `now`.
- Payloads are never logged. Log events and fields are in contracts/logging.md. Every record
  carries `engine` (the configured `SCHEDULER_ENGINE`, injected as an option); records about one
  run also carry `runId` and `attempt` (Constitution VI).
- Commits follow Conventional Commits, ideally one task each.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Branch, new dependency and configuration

- [X] T001 Create and switch to branch `002-schedule-api` from `main` before the first commit (plan.md Notes). The uncommitted `specs/002-schedule-api/` and `docs/` changes come with it
- [X] T002 Add `cron-parser` (current major) to `dependencies` in packages/infrastructure/package.json and run `pnpm install` to update pnpm-lock.yaml (research "New dependencies")
- [X] T003 Add the 7 api variables to the `api` object in packages/infrastructure/src/config/schema.ts: `DEFAULT_TIMEZONE`, `RETRY_MAX_ATTEMPTS`, `TIMEOUT_FILE_READ_MS`, `TIMEOUT_FILE_IMPORT_MS`, `TIMEOUT_FORM_FILL_MS`, `TIMEOUT_EMAIL_MS`, `MAX_IMPORT_FILES`. Add the matching `ApiConfig` fields: `defaultTimezone`, `retryMaxAttempts`, `timeoutFileReadMs`, `timeoutFileImportMs`, `timeoutFormFillMs`, `timeoutEmailMs`, `maxImportFiles`. Use the defaults, ranges and static messages of contracts/configuration.md, and check the timezone with `Intl.DateTimeFormat`. Write the failing cases first in packages/infrastructure/src/config/load-config.unit.test.ts: defaults applied, out-of-range values, a bad timezone, and messages that never echo the value
- [X] T004 [P] List the 7 variables with their defaults and one-line comments in .env.example (enforced by packages/infrastructure/src/config/env-example.unit.test.ts)
- [X] T005 Add the 7 new `ApiConfig` fields, at their defaults, to `testConfig` in apps/api/test/support/create-test-app.ts (depends on T003)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Entities, ports, persistence, adapters and wiring that every story uses

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Domain (`packages/domain`, LAYER: domain)

- [X] T006 [P] Add the 7 domain errors to packages/domain/src/schedules/errors.ts: `InvalidPayloadError`, `UnsupportedTaskTypeError`, `InvalidCronExpressionError`, `ScheduleInPastError`, `ScheduleNotFoundError`, `InvalidStateTransitionError(from, action)` and `IdempotencyKeyConflictError`. Codes and `details` shapes follow data-model §1.5, and no message repeats more than 64 characters of input. Test first in packages/domain/src/schedules/errors.unit.test.ts
- [X] T007 [P] Add the `JsonValue`/`JsonObject` types and `canonicalJson` to packages/domain/src/shared/canonical-json.ts (data-model §1.1). Test first in packages/domain/src/shared/canonical-json.unit.test.ts: keys sorted by UTF-16 code unit, nested objects, array order kept, unicode, no whitespace, numbers serialized as `JSON.stringify` does
- [X] T008 [P] Add the value objects, testing them first in packages/domain/src/schedules/value-objects.unit.test.ts (depends on T006):
  - `TaskType` and `isTaskType`, plus the `ScheduleStatus`, `RunStatus` and `CancelReason` types, in packages/domain/src/schedules/task-type.ts;
  - branded `IdempotencyKey`, `SourceName` and `RequestFingerprint` factories in packages/domain/src/schedules/idempotency.ts. Invalid input throws `InvalidPayloadError` with path `idempotencyKey` or `source`;
  - `ExecutionSettings` (integers 1–10 and 1000–300000) in packages/domain/src/schedules/execution-settings.ts
- [X] T009 [P] Add the `Timing` value object to packages/domain/src/schedules/timing.ts. `Timing.once(at)` builds a one-off timing. `Timing.cron(expr, tz)` trims the expression and requires exactly 5 whitespace-separated fields, otherwise it throws `InvalidCronExpressionError` with `syntax`. Test first in packages/domain/src/schedules/timing.unit.test.ts (depends on T006)
- [X] T010 [P] Add the path grammar (packages/domain/src/schedules/payloads/path-grammar.ts) and placeholder extraction over any JSON value (packages/domain/src/schedules/payloads/placeholders.ts), following contracts/task-payloads.md. Test first in path-grammar.unit.test.ts and placeholders.unit.test.ts in the same folder:
  - paths: absolute, a leading `\`, drive prefixes, UNC and `\\?\` prefixes, `..`, empty or `.` segments, control characters, and the 1024-character limit;
  - placeholders: nested occurrences are found, and placeholders with inner whitespace are not matched
- [X] T011 Add the `TaskPayload` discriminated union and `TaskPayload.of(type, value, { maxImportFiles })` in packages/domain/src/schedules/payloads/task-payload.ts and packages/domain/src/schedules/payloads/index.ts. It enforces the D invariants of contracts/task-payloads.md §Domain invariants with an exhaustive switch, and collects every violation into one `InvalidPayloadError` with paths such as `payload.files[1]`. Write focused tests first in packages/domain/src/schedules/payloads/task-payload.unit.test.ts (depends on T006, T008, T010)
- [X] T012 [P] Add the `TaskRun` entity in packages/domain/src/schedules/task-run.ts: `TaskRun.plan({ id, scheduleId, scheduledAt, now })`, `TaskRun.rehydrate(props)`, `cancel(reason, now)` and `dueNow(now)`. `cancel` and `dueNow` work only from `pending` or `retrying` and otherwise throw `InvalidStateTransitionError`. `version` increments on every change. Add the read-only `RunAttempt` type in packages/domain/src/schedules/run-attempt.ts (data-model §1.3–§1.4). Test first in packages/domain/src/schedules/task-run.unit.test.ts (depends on T006, T008)
- [X] T013 Add the `Schedule` aggregate in packages/domain/src/schedules/schedule.ts, with the fields of data-model §1.2 and these parts (depends on T009, T011, T012):
  - `Schedule.create({ id, runId, type, payload, timing, settings, idempotency, source, originCorrelationId, firstDueAt, now })` returns `{ schedule, change }`, where `change.toHandOff` holds the one new `pending` run;
  - `Schedule.rehydrate(props)` also accepts `completed`;
  - the `ScheduleChange` type `{ updatedRuns, newRuns, toHandOff, toWithdraw }`.
  The lifecycle methods are added in US4 (T064). Test first in packages/domain/src/schedules/schedule.unit.test.ts
- [X] T014 Export every new domain type, error and function from packages/domain/src/index.ts (depends on T006–T013)

### Contracts (`packages/contracts`, LEAF: zod only)

- [X] T015 [P] Add the 6 new codes to `ErrorCode` in packages/contracts/src/errors.ts: `UNSUPPORTED_TASK_TYPE`, `INVALID_CRON_EXPRESSION`, `SCHEDULE_IN_PAST`, `SCHEDULE_NOT_FOUND`, `INVALID_STATE_TRANSITION`, `IDEMPOTENCY_KEY_CONFLICT`. Update packages/contracts/src/errors.unit.test.ts to match
- [X] T016 [P] Add the shared schedule schemas and constants:
  - zod enums `TaskType`, `ScheduleStatus`, `RunStatus`, `CancelReason` and `AttemptOutcome` in packages/contracts/src/schedules/enums.ts;
  - `IDEMPOTENCY_KEY_HEADER` and `IDEMPOTENT_REPLAYED_HEADER` in packages/contracts/src/schedules/headers.ts;
  - `ScheduleIdParamSchema` (`z.uuid()`) in packages/contracts/src/schedules/requests.ts
- [X] T017 Add the response schemas `Timing`, `LastRun`, `ScheduleSummary`, `RunSummary`, `AttemptView`, `RunView`, `ScheduleDetail` and a generic `pageSchema(item)` in packages/contracts/src/schedules/responses.ts. They match the components of contracts/http-api.openapi.yaml: ISO-8601 UTC strings, with nullables as specified there. Test in packages/contracts/src/schedules/responses.unit.test.ts. Export T016–T017 from packages/contracts/src/index.ts (depends on T016)

### Application (`packages/application`, LAYER: application)

- [X] T018 [P] Add the ports, each with a DI token following packages/application/src/ports/clock.ts: `SCHEDULE_REPOSITORY`, `SCHEDULE_QUERIES`, `SCHEDULER`, `CRON_CALCULATOR` and `HASHER` (depends on T014):
  - `ScheduleRepository`, `IdempotencyKeyTakenError`, `ConcurrentModificationError` and `SaveResult { skippedRunIds }` in packages/application/src/ports/schedule-repository.ts;
  - `ScheduleQueries`, `ScheduleFilter`, `ScheduleSort` (`createdAt | -createdAt | nextRunAt | -nextRunAt`) and `PageRequest` in packages/application/src/ports/schedule-queries.ts;
  - `SchedulerPort` and `ScheduledDelivery` in packages/application/src/ports/scheduler.ts (contracts/scheduler-port.md);
  - `CronCalculator` and `CronProblem` in packages/application/src/ports/cron-calculator.ts (research R4);
  - `Hasher` in packages/application/src/ports/hasher.ts;
  - the `ScheduleDefaults` type `{ timezone, maxAttempts, timeoutMsByType, maxImportFiles }` in packages/application/src/use-cases/schedules/schedule-defaults.ts;
  - the `ScheduleDraft` type in packages/application/src/use-cases/schedules/schedule-draft.ts (data-model §2.2): `{ type: TaskType; payload: unknown; timing: { scheduleAt: Date } | { cronExpr: string; timezone?: string }; maxAttempts?: number; timeoutMs?: number }`. `scheduleAt` is already a UTC `Date`, because the api parser normalizes it
- [X] T019 [P] Add the read models `ScheduleSummary`, `ScheduleDetail`, `RunSummary`, `AttemptView`, `RunView` and `Page<T>` to packages/application/src/read-models/schedule-views.ts (data-model §2.3) (depends on T014)
- [X] T020 [P] Add `RecordingScheduler` in packages/application/src/testing/recording-scheduler.ts. It records every call, exposes `current(): Map<runId, { attempt, dueAt }>` as an upsert per `(runId, attempt)`, and `failNext(n, error?)` makes the next n calls reject. Add the suite `describeSchedulerProducerContract(test, factory, probe?)`, covering P1, P2 and P4 of contracts/scheduler-port.md, in packages/application/src/testing/scheduler-producer.contract.ts. Run it in packages/application/src/testing/recording-scheduler.contract.test.ts (depends on T018)
- [X] T021 [P] Add `StubCronCalculator`, programmed with a table of `(expr, tz, after) → next | problem`, in packages/application/src/testing/stub-cron-calculator.ts. Add a shared fixture table and `describeCronCalculatorContract(test, factory)` in packages/application/src/testing/cron-calculator.contract.ts. Run it in packages/application/src/testing/stub-cron-calculator.contract.test.ts (depends on T018)
- [X] T022 Add two reusable suites. Each takes a harness that can seed schedules, runs and attempts (depends on T018, T019):
  - `describeScheduleRepositoryContract` in packages/application/src/testing/schedule-repository.contract.ts:
    - `insert`, then find by id and by key;
    - a duplicate key throws `IdempotencyKeyTakenError`;
    - `save` bumps `version`;
    - a stale version throws `ConcurrentModificationError` and rolls back;
    - a run that is no longer open is reported in `skippedRunIds`;
    - new runs are inserted in the same `save`.
  - `describeScheduleQueriesContract` in packages/application/src/testing/schedule-queries.contract.ts:
    - `detail` returns the 5 latest runs;
    - `list` filters, sorts (with `NULLS LAST`) and pages, and reports the right total past the end;
    - `runs` returns a page with attempts ordered by `attemptNo`;
    - `nextRunAt` is null unless the schedule is `active`;
    - `lastRun` excludes open runs;
    - an unknown id gives `null`.
- [X] T023 Add `InMemoryScheduleRepository` and `InMemoryScheduleQueries`, sharing one store, in packages/application/src/testing/in-memory-schedule-store.ts. Include a `beforeInsert` hook so tests can force the key race. Run both T022 suites in packages/application/src/testing/in-memory-schedule-store.contract.test.ts (depends on T022)
- [X] T024 Export the ports, application errors, read models, `ScheduleDefaults` and `ScheduleDraft` from packages/application/src/index.ts. Export the new doubles and suites from packages/application/src/testing/index.ts (depends on T018–T023)

### Infrastructure (`packages/infrastructure`, LAYER: infrastructure)

- [X] T025 Add the `Schedule`, `TaskRun` and `RunAttempt` models to packages/infrastructure/prisma/schema.prisma, with the enums `TaskType`, `ScheduleStatus`, `RunStatus`, `CancelReason` and `AttemptOutcome`. Use snake_case `@@map`/`@map`, and the columns, FKs (`ON DELETE RESTRICT`), unique constraints and indexes of data-model §3. Run `pnpm db:generate` (depends on T001)
- [X] T026 Create packages/infrastructure/prisma/migrations/0001_schedules/migration.sql from the schema diff (`prisma migrate diff --from-migrations … --to-schema-datamodel … --script`). Before it is ever applied, add by hand the CHECK constraints of data-model §3: timing exclusivity, timezone if and only if cron, key if and only if fingerprint, `cancel_reason` if and only if `cancelled`, `max_attempts` 1–10 and `timeout_ms` 1000–300000 (depends on T025)
- [X] T027 Extend packages/infrastructure/src/persistence/prisma/migrations.int.test.ts. Check that `0001_schedules` applies to an empty database and on top of `0000_baseline`. Check that every CHECK constraint and the UNIQUE constraints on `idempotency_key`, `(schedule_id, scheduled_at)` and `(run_id, attempt_no)` reject a violating row (depends on T026)
- [X] T028 [P] Add the row ↔ entity mappers in packages/infrastructure/src/persistence/prisma/schedule.mapper.ts and packages/infrastructure/src/persistence/prisma/task-run.mapper.ts; Prisma types never leave infrastructure. Add round-trip tests in packages/infrastructure/src/persistence/prisma/schedule.mapper.unit.test.ts (depends on T014, T025)
- [X] T029 Add `PrismaScheduleRepository` in packages/infrastructure/src/persistence/prisma/prisma-schedule-repository.ts (depends on T024, T026, T028):
  - `insert` runs in one transaction; Prisma `P2002` on `idempotency_key` becomes `IdempotencyKeyTakenError`;
  - `findById` and `findByIdempotencyKey` load the aggregate with its open runs;
  - `save` updates the schedule `WHERE id AND version` (a mismatch throws `ConcurrentModificationError` and rolls back), and updates each run `WHERE id AND status IN ('pending','retrying')` (0 rows adds the run to `skippedRunIds`);
  - every timestamp comes from the entity, never from a database default.
  Run the T022 repository suite, plus 20 concurrent inserts with one key, in packages/infrastructure/src/persistence/prisma/prisma-schedule-repository.int.test.ts against Testcontainers Postgres
- [X] T030 Add `PrismaScheduleQueries` in packages/infrastructure/src/persistence/prisma/prisma-schedule-queries.ts, using `$queryRaw` with bound parameters only (research R7) (depends on T024, T026):
  - `LEFT JOIN LATERAL` derives `nextRunAt`, for `active` schedules only;
  - `LEFT JOIN LATERAL` also derives `lastRun`: the latest non-open run by `(scheduled_at, id)`. Its `finishedAt` is the latest attempt's `finished_at`, or the run's `updated_at` for a `cancelled` run with no attempt;
  - `ORDER BY` comes from a whitelist of `Prisma.sql` fragments, with `NULLS LAST` and an `id` tiebreaker;
  - `total` comes from a separate `COUNT(*)` with the same filters;
  - `detail` returns the 5 latest runs; `runs` returns a page with attempts ordered by `attempt_no`.
  Run the T022 queries suite in packages/infrastructure/src/persistence/prisma/prisma-schedule-queries.int.test.ts
- [X] T031 [P] Add `Sha256Hasher` (`node:crypto`, lowercase hex) in packages/infrastructure/src/crypto/sha256-hasher.ts, with known-vector tests in packages/infrastructure/src/crypto/sha256-hasher.unit.test.ts (depends on T024)
- [X] T032 [P] Add `CronParserCalculator` in packages/infrastructure/src/time/cron-parser-calculator.ts (depends on T002, T024):
  - before the library sees the expression, it trims it, requires exactly 5 fields, and refuses macros, `?`, `L`, `W` and `#`;
  - it reports `syntax`, `timezone` or `no_future_occurrence`;
  - `nextAfter` returns an occurrence strictly after the given time.
  Run the T021 suite in packages/infrastructure/src/time/cron-parser-calculator.contract.test.ts. Put these cases in packages/infrastructure/src/time/cron-parser-calculator.unit.test.ts:
  - `America/New_York`: the skipped local time on 2026-03-08 does not fire, and the repeated one on 2026-11-01 fires once;
  - `Europe/Berlin`;
  - `Asia/Ho_Chi_Minh`: weekdays at 08:00 give 01:00Z;
  - 29 February is accepted; `0 0 30 2 *` has no future occurrence;
  - day-of-month and day-of-week use OR semantics; 0 and 7 both mean Sunday.
  If the DST cases fail, switch to `croner` and update plan.md's dependency line (research R4)
- [X] T033 [P] Add `LogOnlyScheduler` in packages/infrastructure/src/scheduling/log-only-scheduler.ts. It takes `{ logger, engine }` and logs `scheduler.run_scheduled` (`runId`, `attempt`, `engine`, `dueAt`) and `scheduler.run_unscheduled` (`runId`, `attempt: null`, `engine`) at debug through the `Logger` port. Run the T020 suite in packages/infrastructure/src/scheduling/log-only-scheduler.contract.test.ts (depends on T024)
- [X] T034 Export `PrismaScheduleRepository`, `PrismaScheduleQueries`, `Sha256Hasher`, `CronParserCalculator` and `LogOnlyScheduler` from packages/infrastructure/src/index.ts (depends on T029–T033)

### API composition (`apps/api`, COMPOSITION ROOT)

- [X] T035 [P] Add 7 entries to `DOMAIN_ERROR_STATUS_MAP` in apps/api/src/http/domain-error-status.ts: `VALIDATION_ERROR` 400 (for `InvalidPayloadError`), `UNSUPPORTED_TASK_TYPE` 400, `INVALID_CRON_EXPRESSION` 400, `SCHEDULE_IN_PAST` 400, `SCHEDULE_NOT_FOUND` 404, `INVALID_STATE_TRANSITION` 409, `IDEMPOTENCY_KEY_CONFLICT` 409. Add a completeness test in apps/api/src/http/domain-error-status.unit.test.ts: every map key is an `ErrorCode`, and every `ErrorCode` added after 001 is in the map (research R10) (depends on T015)
- [X] T036 Move the `PRISMA_CLIENT` provider and its disconnect-on-destroy out of apps/api/src/composition/health.module.ts into a new `@Global()` apps/api/src/composition/persistence.module.ts. HealthModule then injects it, so the schedules wiring can share the client without importing HealthModule twice. Behaviour does not change, and the existing health e2e tests stay green
- [X] T037 Add the schedule wiring and import both modules in apps/api/src/app.module.ts (depends on T005, T024, T034, T036):
  - a `@Global()` apps/api/src/composition/scheduling.module.ts binding `SCHEDULER` → `LogOnlyScheduler` (given `engine: config.schedulerEngine`) for both `SCHEDULER_ENGINE` values, `CRON_CALCULATOR` → `CronParserCalculator`, and `HASHER` → `Sha256Hasher`;
  - apps/api/src/composition/schedules.module.ts with `forRoot(config)` binding `SCHEDULE_REPOSITORY` and `SCHEDULE_QUERIES` over `PRISMA_CLIENT`, and providing a frozen `ScheduleDefaults` built from `ApiConfig`. Every schedule use case registered later receives `engine: config.schedulerEngine` as an option, for its log records
- [X] T038 Add e2e Postgres support in apps/api/test/support/postgres.ts, following migrations.int.test.ts. It starts a `postgres:17-alpine` Testcontainer, runs `prisma migrate deploy`, and returns the `databaseUrl`, a Prisma client for seeding, and `truncateSchedules()`. Tests pass the URL to `createTestApp` through `config.databaseUrl` (depends on T026)

**Checkpoint**: Foundation ready. `pnpm lint:arch`, `typecheck` and the unit, contract and integration tests pass. User story work can now begin.

---

## Phase 3: User Story 1 - Create a one-off or recurring task (Priority: P1) 🎯 MVP

**Goal**: `POST /api/schedules` validates the request per task type, stores a schedule and its first `pending` run atomically, hands the run off after commit, and answers `201` with the summary. An optional `Idempotency-Key` gives replay (`200`) or conflict (`409`).

**Independent Test**: create one valid task of each type, one-off and cron. Each gets one `pending` run and one hand-off. The invalid catalogue is refused with every violation listed, and nothing is stored or handed off (quickstart Q1–Q5).

### Tests for User Story 1 ⚠️ (write first; they must fail)

- [X] T039 [P] [US1] Add the e2e test apps/api/test/schedules-create.e2e.test.ts covering US1-AS1 to AS11. It runs against T038 Postgres, overrides `SCHEDULER` with `RecordingScheduler` and `CLOCK` with `FakeClock` (for AS2: Saturday 2026-12-05 → Monday 01:00Z). Assert:
  - `201` with `Idempotent-Replayed: false`, and a body that passes the contracts `ScheduleSummary` schema;
  - exactly one `pending` run in the database;
  - exactly one hand-off, carrying the request's correlation id;
  - the logs contain `schedule.created` and `schedule.handed_off` with the same `correlationId`, and no payload value;
  - every error code, with nothing stored when the request is refused;
  - AS11: the same `Idempotency-Key` sent again gives `200` with `Idempotent-Replayed: true`
- [X] T040 [P] [US1] Add the shared catalogue apps/api/src/schedules/invalid-payloads.fixture.ts (research R2, as amended): at least 10 invalid cases per task type (40+ in total), each `{ name, type, payload, expectedPaths, domainRejects }`, plus valid examples per type. In apps/api/src/schedules/payload-catalogue.unit.test.ts, run every case through the create request schema, expecting exactly `expectedPaths` reported at once. Where `domainRejects` is true, also run it through `TaskPayload.of`, which must reject it. Check that every valid example passes both (SC-002)

### Implementation for User Story 1

- [X] T041 [P] [US1] Add the per-type payload schemas in packages/contracts/src/schedules/payloads.ts, following contracts/task-payloads.md:
  - `z.strictObject` at every level;
  - the path grammar, the `fileRef` pattern and duplicate detection;
  - a `FORM_FILL` `superRefine`: unique keys, defaults that match their type, defined placeholders, `data` that matches the fields, `output` depth ≤ 20;
  - `EMAIL`: addresses via `z.email()`, a subject with no CR or LF, and a body of at most 102,400 UTF-8 bytes measured with `TextEncoder`.
  Write focused tests in packages/contracts/src/schedules/payloads.unit.test.ts
- [X] T042 [US1] Add `createScheduleRequestSchemas({ maxImportFiles })`, `DEFAULT_SCHEDULE_LIMITS` and `IdempotencyKeySchema` to packages/contracts/src/schedules/requests.ts. The create schema has one variant per `type`, plus:
  - exactly one of `scheduleAt` or `cronExpr`, with a root-path message naming both when the rule is broken;
  - `scheduleAt` via `z.iso.datetime({ offset: true })`, normalized to UTC;
  - `cronExpr`: 1–100 characters and 5 fields;
  - `timezone` only with `cronExpr`, checked with `Intl`;
  - `maxAttempts` and `timeoutMs` ranges.
  Test in packages/contracts/src/schedules/requests.unit.test.ts, including the all-violations-at-once property. Export the new schemas from packages/contracts/src/index.ts (depends on T041)
- [X] T043 [US1] Add the shared submission core in packages/application/src/use-cases/schedules/submit-schedule.ts (research R3):
  1. With a key, look up the bound schedule. The fingerprint is `Hasher.sha256(canonicalJson(raw))`. A match is a replay; a mismatch throws `IdempotencyKeyConflictError`.
  2. Otherwise call `parseDraft()`, then `TaskPayload.of`, then apply `ScheduleDefaults`.
  3. Check timing with `Clock` and `CronCalculator`: a past time throws `ScheduleInPastError`; `syntax` or `no_future_occurrence` throws `InvalidCronExpressionError`; `timezone` throws `InvalidPayloadError` with path `timezone`.
  4. `Schedule.create`, then `insert`. On `IdempotencyKeyTakenError`, reload by key and answer replay or conflict as in step 1.
  5. After commit, call `scheduleRun` with the correlation id. A failure is caught and logged as `schedule.handoff_failed`.
  6. Answer with `{ outcome, schedule }`, the summary built from `ScheduleQueries.detail`.
  Log the events of contracts/logging.md, never the payload. Every record carries `engine` (an `engine: EngineName` option); records about the run also carry `runId` and `attempt`
- [X] T044 [US1] Add `CreateSchedule` in packages/application/src/use-cases/schedules/create-schedule.ts and export it from packages/application/src/index.ts. Write the tests first in packages/application/src/use-cases/schedules/create-schedule.unit.test.ts, using the in-memory store, `FakeClock`, `StubCronCalculator`, `RecordingScheduler` and `InMemoryLogger`:
  - one-off and cron success;
  - default timezone, attempts and per-type timeout are stored;
  - past time, bad cron, no future occurrence, bad timezone;
  - replay, including after the time has passed (FR-021);
  - conflict, and the key race forced through the `beforeInsert` hook;
  - a failed hand-off still creates the schedule, leaves the run `pending`, and is logged;
  - the origin correlation id is stored and handed off;
  - no payload appears in the logs, and the per-run records include `runId`, `attempt` and `engine`
- [X] T045 [P] [US1] Add the request parser apps/api/src/schedules/schedule-request.parser.ts (research R2). A missing or non-string `type` throws a `ZodError` with path `type`. An unknown string throws `UnsupportedTaskTypeError`. Otherwise the body is parsed with the create schema into a `ScheduleDraft`. Test in apps/api/src/schedules/schedule-request.parser.unit.test.ts (depends on T042)
- [X] T046 [P] [US1] Add `presentSummary` in apps/api/src/schedules/presenters.ts, mapping the read model to the contracts `ScheduleSummary` (`Date` → `toISOString()`). Test in apps/api/src/schedules/presenters.unit.test.ts that the output passes the contracts schema
- [X] T047 [US1] Add `POST ${API_PREFIX}/schedules` in apps/api/src/schedules/schedules.controller.ts (depends on T043–T046):
  - parse the optional `Idempotency-Key` header with `IdempotencyKeySchema`;
  - pass the body as `rawRequest` and a deferred `parseDraft`;
  - answer `201` or `200`, with `Idempotent-Replayed` set to `true` or `false`;
  - add `@ApiResponse` decorators for 201, 200, 400, 409 and 413.
  In apps/api/src/composition/schedules.module.ts, register `CreateSchedule` via `useFactory`, the request-schemas provider built from `ApiConfig.maxImportFiles`, and the controller
- [X] T048 [US1] Register the `CreateScheduleRequest`, `ScheduleSummary` and error-variant components in apps/api/src/http/openapi-schemas.ts, generated from the contracts schemas
- [X] T049 [P] [US1] Add Bruno requests api-collection/schedules/create-once.bru and api-collection/schedules/create-cron.bru, and api-collection/errors/validation.bru, unsupported-type.bru, bad-cron.bru and in-past.bru

**Checkpoint**: US1 is fully functional. T039 and T040 pass, and quickstart Q1–Q5 work.

---

## Phase 4: User Story 2 - Push tasks from an external system without duplicates (Priority: P1)

**Goal**: `POST /api/schedules/push` requires `idempotencyKey` and `source`. It answers `202` the first time, `200` with `Idempotent-Replayed: true` on a replay, and `409 IDEMPOTENCY_KEY_CONFLICT` on a different request. It never creates duplicates, even under concurrency.

**Independent Test**: push the same request 100 times, 20 of them concurrently. Exactly 1 schedule, 1 run and 1 hand-off exist, with 99 replays. A different body with the same key gets `409` (quickstart Q6–Q7).

### Tests for User Story 2 ⚠️ (write first; they must fail)

- [X] T050 [P] [US2] Add the e2e test apps/api/test/push-idempotency.e2e.test.ts covering US2-AS1 to AS8 and SC-001:
  - 100 pushes with one key, 20 of them concurrent via `Promise.all`, give exactly 1 schedule, 1 run, 1 `RecordingScheduler` call and 99 `200` replays;
  - a create followed by a push with the same key is a conflict;
  - a replay after the schedule was cancelled (set directly through Prisma) shows `cancelled`;
  - a replay of a past one-off succeeds;
  - a reordered payload is a replay;
  - a missing key or source gives `VALIDATION_ERROR`

### Implementation for User Story 2

- [X] T051 [US2] Add `SourceNameSchema` and the push request schema (the create body plus a required `idempotencyKey` and `source`, strict) to packages/contracts/src/schedules/requests.ts. Test in packages/contracts/src/schedules/requests.unit.test.ts, including that `source` is refused on create. Export them from packages/contracts/src/index.ts
- [X] T052 [US2] Add `PushSchedule` in packages/application/src/use-cases/schedules/push-schedule.ts, reusing the T043 core with `entryPoint: "push"`. The fingerprint covers the body without `idempotencyKey` (`source` is included), and the source is stored. Export it from packages/application/src/index.ts. Test first in packages/application/src/use-cases/schedules/push-schedule.unit.test.ts:
  - replay of a past one-off and of a cancelled schedule (rehydrated into the store);
  - conflict on any changed field, including `source`;
  - field order does not matter;
  - 20 concurrent `execute` calls give one schedule and one hand-off
- [X] T053 [US2] Add `parsePushEnvelope(body)` to apps/api/src/schedules/schedule-request.parser.ts. It parses `idempotencyKey` and `source` first, with their own schemas, and returns `{ idempotencyKey, source, rawRequest }`, where `rawRequest` is the body without `idempotencyKey`. Test in apps/api/src/schedules/schedule-request.parser.unit.test.ts (depends on T051)
- [X] T054 [US2] Add `POST ${API_PREFIX}/schedules/push` to apps/api/src/schedules/schedules.controller.ts, declared before any `:id` route. It answers `202` or `200` with `Idempotent-Replayed`, with Swagger decorators. Register `PushSchedule` in apps/api/src/composition/schedules.module.ts and the `PushScheduleRequest` component in apps/api/src/http/openapi-schemas.ts (depends on T052, T053)
- [X] T055 [P] [US2] Add Bruno requests api-collection/schedules/push.bru, api-collection/schedules/push-replay.bru and api-collection/errors/conflict.bru

**Checkpoint**: US1 and US2 both work on their own. Quickstart Q6–Q7 pass.

---

## Phase 5: User Story 3 - Find and inspect tasks and their runs (Priority: P2)

**Goal**: `GET /api/schedules` (filters, sort, paging), `GET /api/schedules/:id` (detail with the 5 latest runs) and `GET /api/schedules/:id/runs` (paged runs with attempts).

**Independent Test**: seed a known set of schedules across types, statuses and sources. Each filter, sort and page returns exactly the expected items and totals. Detail and runs show the stored values (quickstart Q8, Q9, Q13).

### Tests for User Story 3 ⚠️ (write first; they must fail)

- [X] T056 [P] [US3] Add the e2e test apps/api/test/schedules-query.e2e.test.ts covering US3-AS1 to AS9. Seed 45 schedules through the API, with mixed types and sources and statuses set through Prisma. Assert:
  - page 2 of size 20 gives items 21–40 with total 45;
  - combined filters, including `lastRunStatus`;
  - the default sort is newest first; `nextRunAt` sorts with no-next-run schedules last;
  - list items have no `payload`; detail has `payload` and `latestRuns`;
  - runs come with `attempts: []`;
  - an unknown id gives `404`; a malformed id, a bad filter, or `pageSize` 101 gives `400`;
  - a page past the end is empty with the right total;
  - a created schedule is visible on the very next query (SC-006)
- [X] T057 [P] [US3] Add the performance checks for SC-005:
  - packages/infrastructure/src/persistence/prisma/prisma-schedule-queries.perf.int.test.ts: bulk-insert 10,000 schedules with runs in mixed states, run the worst filter-and-sort combinations with `pageSize` 100, assert each takes under 1000 ms, and log the measured time;
  - apps/api/test/schedules-list-perf.e2e.test.ts: seed the same 10,000 rows through the T038 Prisma client, time `GET /api/schedules` with `pageSize=100` for the same combinations, assert each is under 1000 ms, and log the times (measured as the operator gets the page)

### Implementation for User Story 3

- [X] T058 [US3] Add the list query schema and the runs page query schema to packages/contracts/src/schedules/requests.ts. The list query is strict, with `status`, `type`, `source` and `lastRunStatus` filters, `sort` in `createdAt | -createdAt | nextRunAt | -nextRunAt` (default `-createdAt`), `page` ≥ 1 (default 1) and `pageSize` 1–100 (default 20), all coerced from query strings. Test in packages/contracts/src/schedules/requests.unit.test.ts and export from packages/contracts/src/index.ts
- [X] T059 [P] [US3] Add `ListSchedules` (packages/application/src/use-cases/schedules/list-schedules.ts), `GetSchedule` (get-schedule.ts) and `ListRuns` (list-runs.ts). `GetSchedule` and `ListRuns` throw `ScheduleNotFoundError` when the query returns `null`. Test first in list-schedules.unit.test.ts, get-schedule.unit.test.ts and list-runs.unit.test.ts in the same folder. Export the use cases from packages/application/src/index.ts
- [X] T060 [P] [US3] Add `presentDetail`, `presentRunView` and `presentPage` to apps/api/src/schedules/presenters.ts, with tests in apps/api/src/schedules/presenters.unit.test.ts
- [X] T061 [US3] Add `GET ${API_PREFIX}/schedules`, `GET ${API_PREFIX}/schedules/:id` and `GET ${API_PREFIX}/schedules/:id/runs` to apps/api/src/schedules/schedules.controller.ts. Parse `:id` with `ScheduleIdParamSchema` and the queries with the T058 schemas. Register the three use cases in apps/api/src/composition/schedules.module.ts, and the `ScheduleDetail`, `RunView` and page components in apps/api/src/http/openapi-schemas.ts (depends on T058–T060)
- [X] T062 [P] [US3] Add Bruno requests api-collection/schedules/list.bru, api-collection/schedules/detail.bru, api-collection/schedules/runs.bru and api-collection/errors/schedule-not-found.bru

**Checkpoint**: US1, US2 and US3 all work on their own. Quickstart Q8, Q9 and Q13 pass. Both T057 checks (query level and HTTP) print times under 1000 ms.

---

## Phase 6: User Story 4 - Pause, resume and cancel tasks (Priority: P2)

**Goal**: `PATCH /api/schedules/:id/pause|resume|cancel` follow the clarified semantics (research R8):
- pause holds the runs and withdraws them;
- resume hands them off again, or, for a late cron run, cancels it with `PAUSED` and creates the next occurrence;
- cancel cancels the open runs with `USER_CANCELLED`.
Forbidden combinations give `409 INVALID_STATE_TRANSITION` and change nothing. Writes are race-safe.

**Independent Test**: apply every action from every status (12 combinations). Allowed ones change the status and runs as specified. Forbidden ones are refused and change nothing (quickstart Q10–Q12, SC-004).

### Tests for User Story 4 ⚠️ (write first; they must fail)

- [X] T063 [P] [US4] Add the e2e test apps/api/test/schedules-lifecycle.e2e.test.ts covering US4-AS1 to AS8 and SC-004. Override `CLOCK` with `FakeClock` and `SCHEDULER` with `RecordingScheduler`, and seed a `completed` schedule directly through Prisma. Assert:
  - all 12 action × status combinations behave as specified;
  - forbidden ones leave the schedule row and its runs byte-for-byte unchanged, and their details name the `status` and the `action`;
  - pause withdraws, and resume hands the same run off again;
  - a late cron resume gives one `PAUSED` run and one new `pending` run;
  - a late one-off resume makes the run due now;
  - cancel gives `USER_CANCELLED` and a withdrawal;
  - a concurrent pause and cancel give an outcome that matches a serial order;
  - an unknown id gives `404`

### Implementation for User Story 4

- [X] T064 [US4] Add `pause(now)`, `resume(now, nextOccurrence?)` and `cancel(now)` to the `Schedule` aggregate in packages/domain/src/schedules/schedule.ts, each returning a `ScheduleChange` as in research R8 (pause → no run changes, `toWithdraw` = open runs; cancel → open runs cancelled with `USER_CANCELLED`, withdrawn). `resume` handles each held run:
  - time still ahead: unchanged and handed off again;
  - one-off, late: `dueNow`;
  - cron `pending`, late: cancelled with `PAUSED`, plus a new run at `nextOccurrence`;
  - `retrying`, late: `dueNow`.
  If `nextOccurrence` is missing when it is needed, a defensive `DomainError` is thrown. Test first in packages/domain/src/schedules/schedule.unit.test.ts: all 12 combinations (`completed` via `rehydrate`) and every resume branch
- [X] T065 [US4] Add the shared lifecycle flow in packages/application/src/use-cases/schedules/lifecycle.ts:
  1. Load the schedule; if it is missing, throw `ScheduleNotFoundError`.
  2. Decide the change. For resume of a cron schedule, first compute `CronCalculator.nextAfter(expr, tz, now)`.
  3. `save(schedule, change, expectedVersion)`. On `ConcurrentModificationError`, log `schedule.concurrent_modification_retried`, reload and decide once more. A second conflict throws `InvalidStateTransitionError`. Its `status` detail is the status read on the last reload.
  4. Leave out the runs in `skippedRunIds`.
  5. After commit, call `unscheduleRun` and `scheduleRun` best effort, logging `schedule.withdraw_failed` and `schedule.handoff_failed` on failure.
  6. Log `schedule.state_transition_refused` when the action is refused.
  7. Answer with the updated summary, built from `ScheduleQueries.detail` after the commit.
  Every record carries `engine` (an `engine: EngineName` option); records about one run also carry `runId` and `attempt` (the run's `attemptCount + 1`)
- [X] T066 [US4] Add `PauseSchedule`, `ResumeSchedule` and `CancelSchedule` in packages/application/src/use-cases/schedules/pause-schedule.ts, resume-schedule.ts and cancel-schedule.ts, and export them from packages/application/src/index.ts. Test first in pause-schedule.unit.test.ts, resume-schedule.unit.test.ts and cancel-schedule.unit.test.ts in the same folder, using `FakeClock`:
  - pause holds the runs and withdraws them;
  - resume covers every branch, with the replace-on-re-hand-off visible in `RecordingScheduler.current()`;
  - cancel sets `USER_CANCELLED`, withdraws, and leaves a skipped (running) run alone;
  - a concurrent modification is retried once;
  - a failed withdrawal or hand-off still succeeds;
  - the `schedule.paused`, `schedule.resumed` and `schedule.cancelled` events are logged with `engine`, and the per-run records (`handed_off`, `handoff_failed`, `withdraw_failed`) include `runId`, `attempt` and `engine`
- [X] T067 [US4] Add `PATCH ${API_PREFIX}/schedules/:id/pause`, `/resume` and `/cancel` to apps/api/src/schedules/schedules.controller.ts. The body is ignored. Add Swagger decorators for 200, 400, 404 and 409 (`INVALID_STATE_TRANSITION`). Register the three use cases in apps/api/src/composition/schedules.module.ts and the `InvalidStateTransition` component in apps/api/src/http/openapi-schemas.ts (depends on T065, T066)
- [X] T068 [P] [US4] Add Bruno requests api-collection/schedules/pause.bru, api-collection/schedules/resume.bru, api-collection/schedules/cancel.bru and api-collection/errors/invalid-transition.bru

**Checkpoint**: all four stories work on their own. Quickstart Q10–Q12 pass.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Cross-story guarantees, documentation and the Definition of Done gate

- [X] T069 [P] Add the e2e test apps/api/test/handoff-failure.e2e.test.ts (SC-007). Override `SCHEDULER` with a `RecordingScheduler` that fails every call. Create, push and resume still succeed. Every affected run is `pending` in the database, and `schedule.handoff_failed` is logged with `scheduleId` and `runId`
- [X] T070 [P] Extend apps/api/src/http/openapi.unit.test.ts. All 8 operations appear under the `schedules` tag, with every new component and every status and error code listed in contracts/http-api.openapi.yaml (FR-039)
- [X] T071 [P] Add a "Schedules API" section to README.md: create and push examples, the idempotency rules (fingerprint, replay `200` and the header, conflict `409`), pause/resume/cancel semantics, the 7 new variables, and the note that runs stay `pending` until feature 003
- [X] T072 [P] Check that docs/architecture.md (§4 ports, §6 `scheduleRun` upsert, §7 pause/resume) and docs/api-contract.md (`INVALID_STATE_TRANSITION` details, `Idempotent-Replayed: false`, the `sort` values, the fingerprint definition) match research R16, and commit them
- [X] T073 Run the Definition of Done gate: `pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test && pnpm build`. Fix the code, never the rules. The DoD item "engine contract suite passes for both engines" does not apply yet: that suite starts in 003, and both engine values use `LogOnlyScheduler` in 002 (plan, Principle IV)
- [X] T074 Run `docker compose up --build`, then `SCHEDULER_ENGINE=db docker compose up --build`: `/ready` is `ready` and `/docs` lists 8 schedule operations. Then walk through quickstart.md §3 Q1–Q13 and record any deviation

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup and blocks every story.
  - Domain first: T006 → T008/T009/T012, T010 → T011 → T013 → T014.
  - Contracts (T015–T017) run alongside the domain work.
  - Application (T018–T024) needs T014.
  - Infrastructure needs T024 (and T025 needs only T001).
  - API composition: T035 needs T015; T037 needs T034 and T036; T038 needs T026.
- **US1 (Phase 3)**: depends on Foundational.
- **US2 (Phase 4)**: depends on Foundational and on US1's submission core (T043) and create request schema (T042), which push reuses.
- **US3 (Phase 5)**: depends on Foundational only. Its e2e test seeds through `POST /api/schedules`, so in practice run it after US1.
- **US4 (Phase 6)**: depends on Foundational only. Its e2e test creates schedules through `POST /api/schedules`, so in practice run it after US1.
- **Polish (Phase 7)**: depends on all stories. T069 needs US1, US2 and US4.

### User Story Dependencies

```text
Setup ─► Foundational ─┬─► US1 (P1, MVP) ─┬─► US2 (P1)
                       │                  ├─► US3 (P2)   (e2e seeds via US1's endpoint)
                       │                  └─► US4 (P2)   (e2e seeds via US1's endpoint)
                       └──────────────────────────────────► Polish
```

### Within Each User Story

- The e2e test (and the catalogue, for US1) is written first and fails.
- contracts schemas → use cases (unit tests first) → parser and presenters → controller and module → OpenAPI → Bruno.
- `schedules.controller.ts`, `schedules.module.ts`, `openapi-schemas.ts`, `requests.ts` and `presenters.ts` are shared files. Tasks that edit them run in sequence, never in parallel.

---

## Parallel Opportunities

- **Setup**: T004 runs alongside T003.
- **Foundational**:
  - T006, T007, T010, T015 and T016 can start together;
  - then T008, T009 and T012;
  - after T024: T028, T031, T032 and T033;
  - T035 runs as soon as T015 is done.
- **US1**: T039 and T040 (tests), T041 (contracts), and T045/T046 once their inputs exist.
- **US3**: T056 and T057 (tests), then T059 and T060.
- **Across stories**: once US1 is merged, US3 and US4 can be built in parallel. Their files are disjoint except for the shared api files named above.

### Parallel Example: Foundational

```bash
Task: "T006 Domain errors in packages/domain/src/schedules/errors.ts"
Task: "T007 canonicalJson in packages/domain/src/shared/canonical-json.ts"
Task: "T010 Path grammar and placeholders in packages/domain/src/schedules/payloads/"
Task: "T015 New ErrorCode values in packages/contracts/src/errors.ts"
Task: "T016 Enums and headers in packages/contracts/src/schedules/"
```

### Parallel Example: User Story 1

```bash
Task: "T039 e2e apps/api/test/schedules-create.e2e.test.ts"
Task: "T040 Catalogue apps/api/src/schedules/invalid-payloads.fixture.ts + payload-catalogue.unit.test.ts"
Task: "T041 Payload schemas packages/contracts/src/schedules/payloads.ts"
```

### Parallel Example: User Story 3

```bash
Task: "T056 e2e apps/api/test/schedules-query.e2e.test.ts"
Task: "T057 10k perf check prisma-schedule-queries.perf.int.test.ts"
Task: "T059 ListSchedules / GetSchedule / ListRuns use cases"
Task: "T060 Detail, run and page presenters"
```

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1: Setup.
2. Phase 2: Foundational (blocks everything).
3. Phase 3: US1.
4. **Stop and validate**: T039 and T040 green, quickstart Q1–Q5.
5. Demo: schedules can be created and are visible as `pending` runs in PostgreSQL.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 → create with validation and optional idempotency (MVP).
3. US2 → idempotent push for external systems (SC-001).
4. US3 → list, detail and runs (SC-005, SC-006).
5. US4 → pause, resume and cancel (SC-004).
6. Polish → SC-007, OpenAPI completeness, README, DoD gate.

Each step leaves `lint`, `lint:arch`, `typecheck` and `test` green, and the stack healthy.

---

## Notes

- [P] tasks use different files and have no dependency on an incomplete task.
- The [Story] label maps each task to its user story for traceability.
- The shared invalid-payload catalogue lives in `apps/api`, not `packages/domain`, because `contracts-no-backend` forbids contracts tests from importing domain. plan.md, research R2/R14 and contracts/task-payloads.md were amended on 2026-12-04 to match.
- T036 is a small refactor of 001 wiring (`PRISMA_CLIENT` moves to a global module). It changes no behaviour.
- Never edit `0001_schedules` once it has been applied anywhere. A correction needs a new migration.
- If implementation shows the spec or plan is wrong: stop, propose the change, update the spec artifacts, then continue (CLAUDE.md).
