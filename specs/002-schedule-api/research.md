# Research: Schedule API (002)

Phase 0 decisions for [plan.md](./plan.md). Each entry gives the decision, the reason and the
alternatives rejected. Requirement ids (FR-, SC-) refer to [spec.md](./spec.md).

The foundation's decisions (`specs/001-foundation/research.md` R1–R18) still apply: ESM, NestJS 12,
Prisma 7 with the pg adapter, zod v4, Vitest projects by suffix, one exception filter, the
`DOMAIN_ERROR_STATUS` map, controllers mounted under `API_PREFIX` without a global prefix,
OpenAPI generated from contracts schemas, and the Bruno collection.

---

## R1. Layer placement

**Decision**: each concern of this feature lives in exactly one layer.

| Concern | Layer | Why there |
|---|---|---|
| `Schedule`, `TaskRun`, `RunAttempt` (read only), `Timing`, `IdempotencyKey`, `SourceName`, payload invariants, state machines, `canonicalJson`, domain errors | `packages/domain` | Pure rules, no I/O, time passed in |
| Use cases, ports (`ScheduleRepository`, `ScheduleQueries`, `SchedulerPort`, `CronCalculator`, `Hasher`), read models, test doubles and contract suites | `packages/application` | Orchestration only; depends on `domain` |
| Prisma repositories and queries, `CronParserCalculator`, `Sha256Hasher`, `LogOnlyScheduler`, config variables, migration | `packages/infrastructure` | Libraries and drivers |
| Request and response schemas, the per-type payload schemas, enums, error codes | `packages/contracts` | HTTP shape shared with `apps/web` (005) |
| Controllers, request parsing, presenters, wiring, error-code → status entries | `apps/api` | Composition root |

`apps/worker` and `apps/web` do not change in this feature. The web app only recompiles against
the extended contracts.

---

## R2. Where payloads are validated (FR-009–FR-014, SC-002)

**Decision**: there are two layers, each with a defined job.

1. **`packages/contracts` holds the complete user-facing rules.** That is the request schema for
   each task type, as a zod discriminated union on `type`. It reports every violation with its
   field path in one `VALIDATION_ERROR` (FR-009). It includes:
   - the cross-field rules for `FORM_FILL` (placeholders reference defined fields; `data`
     matches the fields), written as a `superRefine`;
   - the path grammar (FR-014) and the email limits (FR-013).
   Unknown fields are rejected with `z.strictObject`. The same schemas will drive the web form
   in 005 (Constitution IX).
2. **`packages/domain` guards invariants** in the payload value objects. These are the
   safety-relevant subset:
   - sandbox path grammar;
   - list bounds (files, recipients);
   - unique template keys and placeholder references;
   - an exhaustive switch on the type.
   A violation throws `InvalidPayloadError` (code `VALIDATION_ERROR`, 400). This is defence in
   depth: through the API it can only fire if the contracts schema has a bug. It also protects
   the use cases when they are called from tests or, later, from the worker.

**The configured file limit** (`MAX_IMPORT_FILES`) is a runtime value, so contracts exports a
factory, `createScheduleRequestSchemas({ maxImportFiles })`:
- `apps/api` builds the schemas once at startup from the config, so a too-long list is reported
  together with every other violation;
- `DEFAULT_SCHEDULE_LIMITS` (20) serves the web app;
- the domain receives the same limit through the use-case options.

**Unknown task type** (`UNSUPPORTED_TASK_TYPE`, FR-009): a discriminated union would report it
as a generic union issue. So the api's request parser checks `type` first:
- missing or not a string → `VALIDATION_ERROR` with path `type`;
- a string that is not a `TaskType` → the domain error `UnsupportedTaskTypeError`.
Only then is the variant schema applied.

**Time- and cron-dependent checks run in the use case, not in zod.** `SCHEDULE_IN_PAST` needs
the `Clock`. `INVALID_CRON_EXPRESSION` and "no future occurrence" need the `CronCalculator`.
They must also run *after* the idempotency lookup (FR-021). Consequently a request that is both
malformed and in the past first gets `VALIDATION_ERROR`, and `SCHEDULE_IN_PAST` only once it is
well formed. One envelope carries one code, so this ordering is unavoidable and is documented in
the OpenAPI description.

**The timezone** is checked in contracts with the built-in `Intl.DateTimeFormat` (`timeZone`
option; an invalid name throws `RangeError`). That is a language built-in, not a library, so
contracts stays zod-only. The `CronCalculator` adapter re-checks it, which matters for callers
that bypass contracts.

**Duplicated grammar**: the path grammar and the placeholder grammar exist in both contracts
and domain, because neither may import the other. They are specified once, in
[contracts/task-payloads.md](./contracts/task-payloads.md). Drift is caught by one shared
fixture catalogue, `invalid-payloads.fixture.ts` (SC-002's 40+ cases). It lives in
`apps/api/src/schedules/`, the only place allowed to import both `contracts` and `domain`
(`contracts-no-backend` and `domain-only-self` apply to test files too). One api unit test,
`payload-catalogue.unit.test.ts`, runs every case against the contracts request schemas and
against `TaskPayload.of`, with a flag per case marking whether the domain must also reject it.
The contracts and domain packages keep their own focused unit tests. (Amended 2026-12-04 during
`/speckit-tasks`: the catalogue was first placed in `domain`, which `lint:arch` forbids.)

**Alternatives considered**:
- *Domain-only validation* (contracts accepts `payload: unknown`): the web app would lose
  shared form validation (Constitution IX).
- *Contracts-only validation*: leaves the domain trusting its callers, which the constitution
  forbids ("invalid state → DomainError").
- *A shared rules package* imported by both: a new package, and domain would gain a dependency.
  Both need approval (CLAUDE.md guardrails), which is not justified for two regexes.

---

## R3. Idempotency (FR-015–FR-023, SC-001)

**Decision**:

- **Key and source** are parsed first, with their own contracts schemas, from the
  `Idempotency-Key` header (create) or from `idempotencyKey`/`source` in the body (push).
  - Key pattern: `^[A-Za-z0-9._:-]{1,128}$`. Source pattern: `^[A-Za-z0-9._:-]{1,64}$`
    (FR-016).
  - A push without them → `VALIDATION_ERROR`.
  - The domain value objects `IdempotencyKey` and `SourceName` enforce the same patterns.
- **Fingerprint (FR-018)**: SHA-256 hex of the canonical JSON of the request *as submitted*:
  - for push: the body without `idempotencyKey`;
  - for create: the whole body.
  - Canonical JSON (domain `canonicalJson`): object keys sorted by code unit, no whitespace,
    array order kept, numbers and strings as `JSON.stringify` emits them.
  - Hashing goes through a new port, `Hasher.sha256(text)`, whose adapter `Sha256Hasher` uses
    `node:crypto`.
  - Effects of hashing the raw request rather than the parsed one:
    - an omitted default and an explicit default differ (spec Assumptions, "Strict
      fingerprint");
    - `source` is part of a push's fingerprint;
    - a create with key K and a push with key K always differ, because only the push carries
      `source` (spec Edge Cases).
- **Lookup before validation (FR-021, spec edge case "Replay of a request that is now
  invalid")**: both submission use cases take a **deferred parser**,
  `parseDraft: () => ScheduleDraft`, built by the controller from the contracts schema. Flow:
  1. If a key is given, load the schedule bound to it.
     - Found, same fingerprint → replay (FR-019).
     - Found, different fingerprint → `IdempotencyKeyConflictError` (FR-020).
  2. Otherwise call `parseDraft()`. A `ZodError` propagates to the filter → 400.
  3. Domain checks, then time and cron checks (R2).
  4. Insert, then hand off (R5).
  This keeps the order rule inside the use case (Constitution II: no business rules in
  controllers). The controller still does all parsing with contracts schemas, only later.
- **Concurrency (FR-022)**:
  - Uniqueness is guaranteed by `UNIQUE(idempotency_key)` on `schedules`.
  - The repository turns the unique violation (Prisma `P2002` on that column) into
    `IdempotencyKeyTakenError`, an application-level signal, not an HTTP error.
  - The use case then reloads by key and answers replay or conflict, as in step 1.
  - No lock or advisory lock is needed. The loser's transaction inserted nothing, so it has no
    side effects and makes no hand-off.
- **Replays** answer `200` with header `Idempotent-Replayed: true` and the schedule's
  *current* summary, so a replay of a cancelled schedule shows `cancelled`. First creation
  answers `201` (create) or `202` (push), with `Idempotent-Replayed: false`.

**Alternatives considered**:
- *Fingerprint of the parsed, defaulted request*: it equates omitted and explicit defaults. But
  a replay would then have to be parsed with the current rules, which breaks the spec's
  "replay still returns after a rule change", and a change of an env default would change the
  fingerprint.
- *Storing the canonical JSON instead of a hash*: up to ~1 MB per row for nothing.
- *Validating before the lookup*: simpler, but it violates FR-021 for a one-off whose time has
  passed.
- *Two use cases called by the controller* (`ResolveReplay`, then `CreateSchedule`): it puts
  the ordering rule in the controller.

---

## R4. Cron evaluation (FR-003, FR-005, FR-032, SC-003)

**Decision**:
- **Port**: `CronCalculator` in `application`:
  ```ts
  interface CronCalculator {
    /** `null` when valid; otherwise why not. Never throws for bad input. */
    check(expr: string, timezone: string): CronProblem | null;   // 'syntax' | 'timezone' | 'no_future_occurrence'
    /** First occurrence strictly after `after`, or null if none within the search horizon. */
    nextAfter(expr: string, timezone: string, after: Date): Date | null;
  }
  ```
- **Adapter**: `CronParserCalculator` in `infrastructure`, using `cron-parser`, the library
  named in `docs/architecture.md` §4 (current major, which evaluates timezones and DST
  correctly).
  - **Exactly 5 fields**: the expression is trimmed and split on whitespace, and must have
    exactly 5 fields; otherwise `syntax`. Seconds fields, `@daily`-style macros and `?` are
    refused before the library sees the expression, because the library also accepts 6
    fields.
  - **No future occurrence** ("30 February"): `nextAfter` returns `null` (or the library
    throws while iterating), and `check` reports `no_future_occurrence`. The search horizon is
    the library's default iteration limit, which covers yearly rules such as 29 February.
  - **DST behaviour is fixed by contract tests**: a skipped local time does not fire that day,
    and a repeated local time fires once (spec Edge Cases). The tests use `America/New_York`
    (2026-03-08, 2026-11-01) and `Europe/Berlin`, plus `Asia/Ho_Chi_Minh` (no DST), together
    satisfying SC-003's three timezones. If the library fails them, the fallback is `croner`
    (zero dependencies, timezone-aware). Switching changes one adapter and its dependency
    line in plan.md.
  - **Amended 2026-12-04 (implementation, T032)**: `cron-parser` 5 passes the repeated-time
    cases but moves a skipped local time forward (02:30 on a spring-forward day fires at 03:30).
    Instead of switching libraries, the adapter drops every occurrence whose local wall-clock
    hour and minute (via `Intl`) are not allowed by the expression, so a skipped time does not
    fire that day. This adds no dependency, and the DST unit tests prove it. `croner` stays the
    fallback if other cases fail.
  - **Impossible dates**: the library refuses expressions such as `0 0 30 2 *` at parse time
    ("Invalid explicit day of month definition"). The adapter reports that as
    `no_future_occurrence`, and every other parse error as `syntax`.
  - **Day-of-month and day-of-week** both restricted: OR semantics, as in Vixie cron and the
    library. This is documented in task-payloads.md.
- **The use case maps the results**:
  - `syntax` / `no_future_occurrence` → `InvalidCronExpressionError` (`INVALID_CRON_EXPRESSION`);
  - `timezone` → `InvalidPayloadError` with path `timezone` (`VALIDATION_ERROR`).
- **The default timezone** (`DEFAULT_TIMEZONE`, default `Asia/Ho_Chi_Minh`) is injected into the
  use cases as an option, never read from the environment (001 FR-015).
- **Test doubles**: use-case tests use `StubCronCalculator` (in `@sta/application/testing`),
  which is programmed with a table of `(expr, tz, after) → next | problem`. The shared contract
  suite `cronCalculator.contract.ts` takes the same fixture table and runs against both the
  stub and the real adapter, as the constitution requires for a port with two implementations.
  The DST cases live in the adapter's own unit tests, because the stub merely replays its
  table.

**Alternatives considered**:
- *A hand-written 5-field evaluator in domain*: it reimplements DST handling, which is risky
  and untestable without a reference.
- *Validating cron in contracts with a regex*: it cannot detect "never fires" and duplicates
  the library.
- *`node-cron`*: a scheduler, not a calculator.

---

## R5. Scheduler hand-off in this feature (FR-006, FR-030–FR-033, SC-007)

**Decision**:
- **Port**: `SchedulerPort` is declared in `application` with **only the producer half** that
  002 uses:
  ```ts
  interface ScheduledDelivery { runId: string; attempt: number; dueAt: Date; correlationId: string }
  interface SchedulerPort {
    scheduleRun(d: ScheduledDelivery): Promise<void>;   // upsert per (runId, attempt): a new dueAt replaces the old one
    unscheduleRun(runId: string): Promise<void>;        // best effort; unknown run → no-op
  }
  ```
  Feature 003 adds `start`, `stop` and `health` to the same interface. The full producer
  semantics, including **replace-on-re-hand-off** (FR-032), are in
  [contracts/scheduler-port.md](./contracts/scheduler-port.md). That file becomes part of
  003's engine contract suite.
- **Adapter wired in `apps/api` until 003**: `LogOnlyScheduler` (infrastructure). It logs
  `scheduler.run_scheduled` / `scheduler.run_unscheduled` at `debug` and does nothing else.
  - Runs stay `pending` in PostgreSQL, which is the source of truth (Constitution III).
  - 003's startup resync submits every `pending` run, so nothing created now is lost.
  - Both `SCHEDULER_ENGINE` values use it in 002.
  - 003 replaces the provider in `apps/api/src/composition/scheduling.module.ts`.
- **Hand-off happens after commit**, outside the transaction.
  - Failures are caught, logged as `schedule.handoff_failed` (warn, with `scheduleId`,
    `runId`, `err`) and do not fail the request (FR-006).
  - Withdrawals (pause, cancel, and the cancelled run in a late resume) are likewise
    best-effort; a failure is logged as `schedule.withdraw_failed`.
  - The hand-off carries the request's correlation id (Constitution VI).
- **Test doubles**: `RecordingScheduler` (in `@sta/application/testing`). It records calls and
  the current upsert state per `(runId, attempt)`, and can be told to fail the next N calls (for
  SC-007). The contract suite `schedulerProducer.contract.ts` runs against `RecordingScheduler`
  and `LogOnlyScheduler`. It checks that both resolve, that repeated `scheduleRun` and
  `unscheduleRun` of an unknown run are harmless, and the replace semantics where the
  implementation exposes state.

**Alternatives considered**:
- *Implementing the DB engine's producer side now* (`scheduler_jobs` inserts): it pulls 003's
  table and lease design into 002.
- *A BullMQ producer now*: same objection, and it also needs Redis job ids that 003 must
  design.
- *Failing the request when the hand-off fails*: it contradicts FR-006 and Constitution III.

---

## R6. Write model, transactions and concurrency (FR-005, FR-030–FR-036)

**Decision**:
- **Aggregate**: a `Schedule` plus its **open runs** (`pending` and `retrying`). Lifecycle
  commands only touch those runs. Methods take `now` and return the run changes:
  - `schedule.pause(now)`;
  - `schedule.resume(now, nextOccurrence)`;
  - `schedule.cancel(now)`.
  An invalid transition throws `InvalidStateTransitionError` with
  `details: [{ path: "status", message: "<from>" }, { path: "action", message: "<action>" }]`.
  This is the envelope form of api-contract's `{ from, action }`, because detail entries are
  `{path, message}`.
- **Repository port `ScheduleRepository`**:
  - `insert(schedule, firstRun)`: one transaction.
  - `findById(id)`: returns the aggregate.
  - `findByIdempotencyKey(key)`: returns the aggregate.
  - `save(schedule, change, expectedVersion)`: one transaction. It updates the schedule
    `WHERE id = $1 AND version = $expected` and bumps `version`. It updates each changed run
    conditionally, `WHERE id = $1 AND status IN ('pending','retrying')`, and inserts new runs.
  - Results of `save`:
    - schedule version mismatch → `ConcurrentModificationError` (application-level), and the
      transaction rolls back;
    - a run that is no longer open (in 003, a worker started it) → that run is skipped. It is
      reported in the result, so the use case does not hand off or withdraw it. This is how
      "a run that is executing is not interrupted" (FR-033) survives races.
- **Concurrency (FR-036)**: on `ConcurrentModificationError` the lifecycle use case reloads
  and re-decides once against the new state. If the action is no longer allowed it throws
  `InvalidStateTransitionError`; a second conflict → also `InvalidStateTransitionError`. In both
  cases the `status` detail is the status read on the last reload. Two
  rounds bound the work under contention, and every outcome matches some serial order (US4-AS7).
- **No `UnitOfWork` port in 002**: each write touches one aggregate in one repository call. A
  generic unit of work arrives only if 003 needs cross-aggregate transactions (Constitution
  VIII).
- **Versions**: `schedules.version` and `task_runs.version` (for 003's compare-and-set start)
  both increment on every change.

**Alternatives considered**:
- *Pessimistic `SELECT … FOR UPDATE`*: needs transaction-scoped repositories and gives nothing
  more for one-row aggregates.
- *Retrying indefinitely*: unbounded latency.
- *A partial unique index "one open run per schedule"*: correct for 002, but it would break
  003. There, a cron run that is `retrying` coexists with the next occurrence's `pending` run.

---

## R7. Read side: lists, detail, runs (FR-024–FR-029, SC-005, SC-006)

**Decision**:
- **Query port `ScheduleQueries`** (application). It returns read models (plain objects in
  `application/src/read-models/`), not entities:
  - `list(filter, sort, page)` → `{ items: ScheduleSummary[], total }`;
  - `detail(id)` → `ScheduleDetail | null`, which includes the 5 latest runs;
  - `runs(scheduleId, page)` → `{ items: RunView[], total } | null`, where `null` means an
    unknown schedule.
  The use cases are `ListSchedules`, `GetSchedule` and `ListRuns`. The last two throw
  `ScheduleNotFoundError` on `null`.
- **Derived fields** are computed in SQL, not stored, so nothing can drift (Constitution III).
  - **`nextRunAt`**: when the schedule is `active`, the smallest `next_attempt_at` among its open
    runs; otherwise `null` (spec FR-025 as clarified: none while `paused`).
  - **`lastRun`**: the run with the greatest `scheduled_at` (tie → greatest id) whose status is
    *not* open. That is "the most recent run other than the upcoming one", made precise. In
    002 such runs are always `cancelled`. From 003 on they can be `running`, `success` or
    `failed`.
  - The Prisma adapter uses `$queryRaw` with `LEFT JOIN LATERAL` subqueries for both fields.
    Values are bound as parameters. `ORDER BY` comes from a whitelist of `Prisma.sql`
    fragments: `created_at`, and `next_run_at NULLS LAST` in both directions, with `id` as the
    tiebreaker.
  - Filters (`status`, `type`, `source`, `lastRunStatus`) are ANDed.
  - `total` comes from a separate `COUNT(*)` with the same filters, so a page past the end
    still reports the right total (spec Edge Cases).
- **Indexes**:
  - `task_runs (schedule_id, status, next_attempt_at)` serves `nextRunAt`;
  - `task_runs (schedule_id, scheduled_at DESC, id DESC)` serves `lastRun`, the latest runs
    and the runs page;
  - `schedules (created_at DESC, id DESC)` serves the default sort;
  - `schedules (status)`, `(type)` and `(source)` serve the filters.
- **Performance check (SC-005)**: an integration test seeds 10,000 schedules (with runs in
  mixed states). It asserts that the worst filter-and-sort combination returns a page of 100
  in under 1 s against the Testcontainers Postgres, and logs the measured time. An e2e test
  repeats the check over HTTP (`GET /api/schedules`), which is how the operator receives the
  page.
- **Read-your-writes (FR-029)** holds by construction: one primary database, no cache, and
  reads issued after the write's commit.

**Alternatives considered**:
- *Denormalized `next_run_at` / `last_run_*` columns on `schedules`*: faster sorting, but every
  run transition in 003 would have to maintain them, which is a second source of truth.
- *Prisma `findMany` with relation includes*: it cannot sort or filter by a derived per-row
  value without loading everything.
- *A database view*: Prisma 7 supports views only partially. Raw SQL inside one adapter is
  simpler and is covered by the same contract suite as the in-memory implementation.

---

## R8. Pause, resume and cancel semantics (clarification 2026-12-04; FR-030–FR-034)

**Decision**: this implements the clarified option A literally.

| Action | From | Schedule change | Run changes (open runs only) | Scheduler calls (after commit) |
|---|---|---|---|---|
| pause | `active` | → `paused` | none (runs are held) | `unscheduleRun` for each open run |
| resume | `paused` | → `active` | see below | `scheduleRun` for each resulting open run |
| cancel | `active`, `paused` | → `cancelled` | every open run → `cancelled` (`USER_CANCELLED`), `next_attempt_at = null` | `unscheduleRun` for each cancelled run |

**Resume**, for each held run, evaluated against `now`:
- `next_attempt_at > now` → unchanged; hand off again with the same `dueAt`.
- One-off and `next_attempt_at ≤ now` → `next_attempt_at = now`, `scheduled_at` unchanged;
  hand off due now.
- Cron, a `pending` run, and `next_attempt_at ≤ now` → the run → `cancelled` (`PAUSED`). A new
  `pending` run is created at `CronCalculator.nextAfter(expr, tz, now)`; if that is `null`, the
  `INVALID_CRON_EXPRESSION` path cannot happen, because creation already proved a future
  occurrence. A defensive `DomainError` guards it anyway.
  - The new run's `scheduled_at` is strictly after `now`, and the cancelled run's is ≤ `now`.
    Hence `UNIQUE(schedule_id, scheduled_at)` can never collide.
- `retrying` and `next_attempt_at ≤ now` → `next_attempt_at = now`; hand off due now. (Possible
  only from 003 on.)

The cancel-and-create of a late cron resume happens in the same `save` transaction (FR-032).

`completed` is unreachable in 002. It is still covered by domain unit tests, which rehydrate a
completed schedule to prove that all 12 combinations behave as specified (SC-004).

**The re-hand-off replaces the earlier one** (FR-032, last sentence). This is a `SchedulerPort`
contract obligation (R5) because `scheduleRun` is an upsert per `(runId, attempt)`. It matters
when a pause's withdrawal failed. With `LogOnlyScheduler` it is trivially true, and 003's
engines must prove it in their contract suite.

---

## R9. HTTP surface (FR-001, FR-008, FR-015–FR-028, FR-035, FR-040)

**Decision**: endpoints under `/api` (controller path `${API_PREFIX}/schedules`):

| Method | Path | Success | Notes |
|---|---|---|---|
| POST | `/api/schedules` | `201`; `200` on replay | optional `Idempotency-Key` header |
| POST | `/api/schedules/push` | `202`; `200` on replay | `idempotencyKey` and `source` required in the body |
| GET | `/api/schedules` | `200` | `status`, `type`, `source`, `lastRunStatus`, `sort`, `page`, `pageSize` |
| GET | `/api/schedules/:id` | `200` | detail + `latestRuns` (5) |
| GET | `/api/schedules/:id/runs` | `200` | `page`, `pageSize` |
| PATCH | `/api/schedules/:id/pause` | `200` | no body |
| PATCH | `/api/schedules/:id/resume` | `200` | no body |
| PATCH | `/api/schedules/:id/cancel` | `200` | no body |

- **Response header `Idempotent-Replayed`**: `true` or `false` on both POSTs.
- **`:id`**: parsed with `z.uuid()`; a malformed id → `VALIDATION_ERROR` (FR-028).
- **Query strings**:
  - parsed with a strict contracts schema: unknown parameters → `VALIDATION_ERROR`;
  - `page` ≥ 1 (default 1), `pageSize` 1–100 (default 20);
  - `sort` ∈ `createdAt | -createdAt | nextRunAt | -nextRunAt` (default `-createdAt`).
- **The `push` route** is declared before `:id` routes. There is no `GET /push`, so no ambiguity
  arises.
- **PATCH bodies**: a body on a lifecycle PATCH is ignored. Express parses it, but the
  controller does not read it.
- **Times** are ISO-8601 UTC with milliseconds (`toISOString()`). `scheduleAt` is accepted only
  as an ISO-8601 date-time *with* `Z` or an offset (`z.iso.datetime({ offset: true })`) and is
  normalized to UTC (FR-040).
- **Presenters** in `apps/api/src/schedules/presenters.ts` map read models to contracts response
  types. Each response is checked against its contracts schema in e2e tests.

---

## R10. Error codes (FR-037)

**Decision**: add these codes to contracts' `ErrorCode` and to `DOMAIN_ERROR_STATUS_MAP`:

| Domain error class (`packages/domain`) | Code | HTTP |
|---|---|---|
| `InvalidPayloadError` | `VALIDATION_ERROR` | 400 |
| `UnsupportedTaskTypeError` | `UNSUPPORTED_TASK_TYPE` | 400 |
| `InvalidCronExpressionError` | `INVALID_CRON_EXPRESSION` | 400 |
| `ScheduleInPastError` | `SCHEDULE_IN_PAST` | 400 |
| `ScheduleNotFoundError` | `SCHEDULE_NOT_FOUND` | 404 |
| `InvalidStateTransitionError` | `INVALID_STATE_TRANSITION` | 409 |
| `IdempotencyKeyConflictError` | `IDEMPOTENCY_KEY_CONFLICT` | 409 |

- `IdempotencyKeyTakenError` and `ConcurrentModificationError` are **application-level**
  signals. They are handled inside the use cases and never reach HTTP. If one escaped, it
  would map to 500, which is the correct outcome for a bug.
- A unit test asserts that every code in the map is in `ErrorCode` and that every non-001 code
  in `ErrorCode` is in the map.

---

## R11. Configuration (FR-004, FR-003, FR-011)

**Decision**: new `apps/api` variables. They are added to the api schema only, because the
worker reads none of them until 003. The authoritative table is
[contracts/configuration.md](./contracts/configuration.md).
- `DEFAULT_TIMEZONE`;
- `RETRY_MAX_ATTEMPTS`;
- `TIMEOUT_FILE_READ_MS`, `TIMEOUT_FILE_IMPORT_MS`, `TIMEOUT_FORM_FILL_MS`, `TIMEOUT_EMAIL_MS`;
- `MAX_IMPORT_FILES`.

The defaults are those of `docs/architecture.md` §8. Ranges equal the override ranges
(FR-004), so a stored default is always a valid override. Values are injected into the use
cases as a `ScheduleDefaults` options object.

---

## R12. Logging (FR-038)

**Decision**: the use cases log through the `Logger` port, and the correlation id is injected
automatically (001). New events are listed in [contracts/logging.md](./contracts/logging.md):
- `schedule.created` (with `entryPoint: create|push`);
- `schedule.replayed`;
- `schedule.idempotency_conflict`;
- `schedule.handed_off`;
- `schedule.handoff_failed`;
- `schedule.withdraw_failed`;
- `schedule.paused`, `schedule.resumed`, `schedule.cancelled`;
- `schedule.state_transition_refused`.
All of them carry `scheduleId` and `engine` (the configured `SCHEDULER_ENGINE`, injected as an
option). Records about one run also carry `runId` and `attempt` (Constitution VI). Payloads are
never logged, because they may contain email addresses and form data.

---

## R13. Database schema and migration

**Decision**: one new migration, `0001_schedules` (folder name follows `0000_baseline`). It
contains:
- the Prisma models `Schedule`, `TaskRun` and `RunAttempt`;
- Postgres enums for `TaskType`, `ScheduleStatus`, `RunStatus`, `CancelReason` and
  `AttemptOutcome`;
- the indexes from R7;
- CHECK constraints that Prisma cannot model, added by hand to the generated `migration.sql`
  before it is first applied:
  - exactly one of `schedule_at` / `cron_expr`;
  - `timezone` is present if and only if `cron_expr` is;
  - `idempotency_key` and `request_fingerprint` are both null or both set;
  - `cancel_reason` is set if and only if `status = 'cancelled'`.

`run_attempts` is created now even though only feature 003 writes to it. FR-027 reads and
returns attempts, and creating the table in the feature that first reads it keeps the read
query and its contract test real. The DB engine's `scheduler_jobs` table stays in 003.

Full columns are in [data-model.md](./data-model.md).

---

## R14. Tests for this feature (Constitution V)

| Level | What |
|---|---|
| unit (domain) | the schedule state machine for all 12 action × status combinations; `Timing`, `IdempotencyKey`, `SourceName`; payload invariants (focused cases); `canonicalJson` (key order, nesting, arrays, unicode); `TaskRun` cancel and reschedule |
| unit (application) | `CreateSchedule`, `PushSchedule`, `ListSchedules`, `GetSchedule`, `ListRuns`, `PauseSchedule`, `ResumeSchedule`, `CancelSchedule`. Each uses in-memory repositories, `FakeClock`, `StubCronCalculator`, `RecordingScheduler` and `InMemoryLogger`. Covers: replay, conflict, the key race (forced through the in-memory repository's hook), lookup before time checks, hand-off failure, a retry after a concurrent modification, all resume branches |
| unit (contracts) | per-type schemas (valid examples and focused invalid cases); the all-violations-at-once property; the query and params schemas |
| unit (api) | the shared catalogue (40+ invalid cases) against both contracts and domain; the request parser (unsupported type vs validation), presenters, completeness of the error-status map |
| contract | `ScheduleRepository` and `ScheduleQueries`: in-memory here, Prisma in integration; `CronCalculator`: stub vs `cron-parser`; `SchedulerPort` producer: recording vs log-only |
| integration | Prisma suites against Testcontainers Postgres; the migration applies on an empty database and on the 001 baseline; CHECK and unique constraints; 20 concurrent inserts with one key; the 10k-row performance check (SC-005) |
| e2e | Supertest on the real module with the Prisma adapters: every endpoint, success and each error code; 100 pushes, 20 concurrent (SC-001); hand-off failure (scheduler provider overridden with a failing `RecordingScheduler`, SC-007); OpenAPI contains every new path |

`FakeClock` controls "now" for the use cases. Database timestamps are written from the
use-case `now`, never from `DEFAULT now()`, so tests stay deterministic.

---

## R15. Documentation deliverables (FR-039)

- **OpenAPI**:
  - zod → JSON Schema components for every new request and response schema (the 001 pattern
    in `openapi-schemas.ts`);
  - `@ApiResponse` decorators per status;
  - the unit test extended to assert the new paths.
- **Bruno**: `api-collection/schedules/` gets one request per endpoint. `api-collection/errors/`
  gets each new error code, plus a replay and a conflict pair.
- **README**: a "Schedules API" section with create and push examples, the idempotency rules,
  and the note that runs stay `pending` until feature 003.

---

## R16. Reference-doc deviations (CLAUDE.md: say why)

These are updated alongside this plan:

1. **`docs/architecture.md` §7, "Cancel / pause / resume"**: pause holds the open runs instead
   of cancelling them; resume re-hands-off, or cancels (`PAUSED`) and re-materializes a late
   cron run. Reason: the spec clarification of 2026-12-04, and the unique
   `(scheduleId, scheduledAt)`.
2. **`docs/architecture.md` §6, "Port"**: `scheduleRun` is an upsert per `(runId, attempt)` in
   which a new `dueAt` replaces the old one (FR-032). The producer half ships in 002 and the
   consumer half in 003.
3. **`docs/api-contract.md`**:
   - `INVALID_STATE_TRANSITION` details use `{path: "status"|"action", message}` entries
     (envelope shape) instead of `{ from, action }`;
   - the response header `Idempotent-Replayed` is sent on first creation too (`false`);
   - `sort` values are spelled out;
   - the fingerprint is defined as the raw request, ignoring field order.
4. **`docs/architecture.md` §4, Ports**: adds `Hasher` and `ScheduleQueries`. `UnitOfWork` is
   deferred (R6).

---

## New dependencies (Constitution VIII)

| Package | Where | Reason |
|---|---|---|
| `cron-parser` | `packages/infrastructure` | 5-field cron evaluation with IANA timezones and DST (R4). It is the library already named in `docs/architecture.md` §4 |

`domain` and `application` stay free of runtime dependencies. Hashing uses `node:crypto` in
infrastructure, the timezone check uses the built-in `Intl`, and UUID v7 ids use the existing
`IdGenerator`.
