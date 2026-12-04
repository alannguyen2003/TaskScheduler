# Data Model: Schedule API (002)

The entities from the spec's Key Entities. For each: owning layer, fields, rules, state
transitions and persistence. The per-type payload rules are in
[contracts/task-payloads.md](./contracts/task-payloads.md). The HTTP shapes are in
[contracts/http-api.openapi.yaml](./contracts/http-api.openapi.yaml).

Conventions:
- **Ids** are UUID v7 strings from `IdGenerator`.
- **Times** are `Date` in code and `timestamptz` in PostgreSQL, always UTC. They are written
  from the use case's `Clock.now()`, never from database defaults.
- **`version`** starts at 0 and increments on every state change (optimistic concurrency).

---

## 1. Domain (`packages/domain`)

### 1.1 Value objects

| Name | Shape | Rules |
|---|---|---|
| `TaskType` | `"FILE_READ" \| "FILE_IMPORT" \| "FORM_FILL" \| "EMAIL"` | closed set; `isTaskType(s)` guard |
| `Timing` | `{ kind: "once"; at: Date } \| { kind: "cron"; expr: string; timezone: string }` | built by `Timing.once(at)` and `Timing.cron(expr, tz)`. `expr` is trimmed, non-empty and has 5 fields. Validity and next occurrence come from `CronCalculator` (application). The future check is done by the use case with `now` |
| `IdempotencyKey` | branded string | `^[A-Za-z0-9._:-]{1,128}$` |
| `SourceName` | branded string | `^[A-Za-z0-9._:-]{1,64}$` |
| `RequestFingerprint` | branded string | 64 lowercase hex chars (SHA-256) |
| `TaskPayload` | discriminated union by `TaskType` | invariants per [task-payloads.md](./contracts/task-payloads.md) §Domain invariants. Built by `TaskPayload.of(type, value, limits)`, which throws `InvalidPayloadError` with all violated paths |
| `ExecutionSettings` | `{ maxAttempts: 1..10; timeoutMs: 1000..300000 }` | integers in range |
| `CancelReason` | `"USER_CANCELLED" \| "PAUSED" \| "OVERLAP_SKIPPED" \| "MISFIRE_SKIPPED"` | 002 writes only the first two |

`canonicalJson(value: JsonValue): string` is a pure function:
- object keys are sorted by UTF-16 code unit, recursively;
- there is no whitespace;
- arrays keep their order;
- strings and numbers are serialized as `JSON.stringify` does.
It is the input of the request fingerprint (research R3).

### 1.2 `Schedule` (aggregate root)

| Field | Type | Notes |
|---|---|---|
| `id` | string | |
| `type` | `TaskType` | immutable |
| `payload` | `TaskPayload` | immutable; stored with defaults applied |
| `timing` | `Timing` | immutable |
| `status` | `ScheduleStatus` | `active` \| `paused` \| `cancelled` \| `completed` |
| `settings` | `ExecutionSettings` | resolved at creation; immutable |
| `idempotency` | `{ key: IdempotencyKey; fingerprint: RequestFingerprint } \| null` | immutable |
| `source` | `SourceName \| null` | only set by push |
| `originCorrelationId` | string | the correlation id of the creating request |
| `createdAt`, `updatedAt` | Date | |
| `version` | number | |
| `openRuns` | `TaskRun[]` | the runs with status `pending` or `retrying`; loaded with the aggregate |

**Behaviour**: every method takes `now`. Each returns a `ScheduleChange`:
`{ updatedRuns, newRuns, toHandOff: TaskRun[], toWithdraw: TaskRun[] }`.

| Method | Allowed from | Effect |
|---|---|---|
| `Schedule.create({…, firstDueAt, now})` | — | status `active`, `version 0`, one new `pending` run at `scheduledAt = nextAttemptAt = firstDueAt`; that run goes to `toHandOff` |
| `pause(now)` | `active` | status → `paused`; runs untouched; `toWithdraw` = all open runs |
| `resume(now, nextOccurrence?)` | `paused` | status → `active`; each open run is handled per research R8; `toHandOff` = the resulting open runs; `toWithdraw` = a late cron run that was cancelled |
| `cancel(now)` | `active`, `paused` | status → `cancelled`; each open run → `cancelled` / `USER_CANCELLED`; `toWithdraw` = those runs |

- **Disallowed transitions**: any other (action, status) pair throws
  `InvalidStateTransitionError(from, action)`.
- **`completed`**: no 002 path produces it (003 does). It is accepted on rehydration.

**State diagram** (002 transitions in bold; `completed` comes from 003):

```text
            pause                     cancel
 [*] ──► **active** ───────► **paused** ───────► **cancelled**
           │  ▲      resume      │
           │  └──────────────────┘
           │ cancel
           └──────────────────────────────────► **cancelled**
 active ──(003: one-off run finished)──► completed
```

### 1.3 `TaskRun` (entity; owned by a schedule)

| Field | Type | Notes |
|---|---|---|
| `id` | string | |
| `scheduleId` | string | |
| `scheduledAt` | Date | the planned occurrence; never changes |
| `nextAttemptAt` | Date \| null | when the next attempt is due. Set while the run is open, null when it is terminal (and while `running`, in 003) |
| `status` | `RunStatus` | `pending` \| `running` \| `retrying` \| `success` \| `failed` \| `cancelled` |
| `attemptCount` | number | 0 in 002 |
| `result` | JSON \| null | written by 003 and 004 |
| `lastError` | `{ code, message, retryable } \| null` | written by 003 |
| `cancelReason` | `CancelReason \| null` | non-null if and only if `status = cancelled` |
| `createdAt`, `updatedAt` | Date | |
| `version` | number | |

**002 behaviour**:
- `TaskRun.plan({ id, scheduleId, scheduledAt, now })` creates a `pending` run with
  `nextAttemptAt = scheduledAt`.
- `cancel(reason, now)`: from `pending` or `retrying`; sets `nextAttemptAt = null`.
- `dueNow(now)`: from `pending` or `retrying`; sets `nextAttemptAt = now` (a late resume).
- Any other source status throws `InvalidStateTransitionError`. The run state machine of
  `docs/architecture.md` §3 is otherwise implemented in 003.

### 1.4 `RunAttempt` (read only in 002)

`attemptNo`, `dueAt`, `startedAt`, `finishedAt?`, `lagMs?`, `outcome`
(`running` \| `success` \| `failed` \| `timeout` \| `stalled`), `errorCode?`, `errorMessage?`,
`correlationId`. Feature 003 creates and changes attempts. 002 only reads them for FR-027.

### 1.5 Domain errors

| Class | `code` | `details` |
|---|---|---|
| `InvalidPayloadError` | `VALIDATION_ERROR` | one entry per violated path |
| `UnsupportedTaskTypeError` | `UNSUPPORTED_TASK_TYPE` | `[{ path: "type", message: "<value, max 64 chars>" }]` |
| `InvalidCronExpressionError` | `INVALID_CRON_EXPRESSION` | `[{ path: "cronExpr", message: "syntax" \| "no future occurrence" }]` |
| `ScheduleInPastError` | `SCHEDULE_IN_PAST` | `[{ path: "scheduleAt", message: "must be after <now ISO>" }]` |
| `ScheduleNotFoundError` | `SCHEDULE_NOT_FOUND` | — |
| `InvalidStateTransitionError` | `INVALID_STATE_TRANSITION` | `[{ path: "status", message: from }, { path: "action", message: action }]` |
| `IdempotencyKeyConflictError` | `IDEMPOTENCY_KEY_CONFLICT` | `[{ path: "idempotencyKey", message: "already used for a different request" }]` |

---

## 2. Application (`packages/application`)

### 2.1 Ports

| Port | Methods | Adapters |
|---|---|---|
| `ScheduleRepository` | `insert(schedule, run)`; `findById(id)`; `findByIdempotencyKey(key)`; `save(schedule, change, expectedVersion)` → `{ skippedRunIds }` | `PrismaScheduleRepository`; `InMemoryScheduleRepository` (testing) |
| `ScheduleQueries` | `list(filter, sort, page)`; `detail(id)`; `runs(scheduleId, page)` | `PrismaScheduleQueries`; `InMemoryScheduleQueries` (testing, reading the in-memory repository's store) |
| `SchedulerPort` (producer half) | `scheduleRun(delivery)`; `unscheduleRun(runId)` | `LogOnlyScheduler` (002 only); `RecordingScheduler` (testing) |
| `CronCalculator` | `check(expr, tz)`; `nextAfter(expr, tz, after)` | `CronParserCalculator`; `StubCronCalculator` (testing) |
| `Hasher` | `sha256(text)` | `Sha256Hasher` |
| existing | `Clock`, `IdGenerator`, `Logger`, `CorrelationContext` | 001 |

**Application-level errors** (never sent over HTTP):
- `IdempotencyKeyTakenError`, thrown by `insert` on a unique violation of the key;
- `ConcurrentModificationError`, thrown by `save` on a version mismatch.

### 2.2 Use cases

Each is a plain class with `execute(input)`, wired with `useFactory`.

| Use case | Input | Output |
|---|---|---|
| `CreateSchedule` | `{ idempotencyKey?, rawRequest: JsonObject, parseDraft: () => ScheduleDraft }` | `{ outcome: "created" \| "replayed", schedule: ScheduleSummary }` |
| `PushSchedule` | `{ idempotencyKey, source, rawRequest, parseDraft }` | same |
| `ListSchedules` | `{ filter, sort, page }` | `Page<ScheduleSummary>` |
| `GetSchedule` | `{ id }` | `ScheduleDetail` |
| `ListRuns` | `{ scheduleId, page }` | `Page<RunView>` |
| `PauseSchedule` / `ResumeSchedule` / `CancelSchedule` | `{ id }` | `ScheduleSummary` |

**Shared types**:
- `ScheduleDraft = { type, payload (unknown, typed per type), timing: { scheduleAt } | { cronExpr, timezone? }, maxAttempts?, timeoutMs? }`.
- `ScheduleDefaults = { timezone, maxAttempts, timeoutMsByType, maxImportFiles }`, passed as
  options.

The correlation id comes from the `CorrelationContext` port, not from the input. Every use case
that answers with a `ScheduleSummary` builds it from `ScheduleQueries.detail` after its write
commits (read-your-writes, FR-029).

**DI tokens** (one per port, following `CLOCK`): `SCHEDULE_REPOSITORY`, `SCHEDULE_QUERIES`,
`SCHEDULER`, `CRON_CALCULATOR`, `HASHER`.

### 2.3 Read models (`application/src/read-models/`)

- `ScheduleSummary`:
  - `id`, `type`, `status`;
  - `timing`: `{ kind: "once", scheduleAt }` or `{ kind: "cron", cronExpr, timezone }`;
  - `source | null`, `idempotencyKey | null`;
  - `maxAttempts`, `timeoutMs`;
  - `createdAt`, `updatedAt`;
  - `nextRunAt | null`;
  - `lastRun: { id, status, scheduledAt, finishedAt | null } | null`.
- `ScheduleDetail` = `ScheduleSummary` + `payload` + `latestRuns: RunSummary[]` (at most 5).
- `RunSummary`:
  - `id`, `scheduledAt`, `nextAttemptAt | null`, `status`, `attemptCount`;
  - `result`, `lastError`, `cancelReason`;
  - `createdAt`, `updatedAt`.
- `RunView` = `RunSummary` + `attempts: AttemptView[]`, ordered by `attemptNo` ascending.
- `Page<T> = { items: T[]; page; pageSize; total }`.

**Derived fields** (research R7):
- `nextRunAt`: when the schedule is `active`, the minimum `nextAttemptAt` of its open runs;
  otherwise `null`.
- `lastRun`: the latest run by `(scheduledAt, id)` whose status is not `pending` or
  `retrying`.
- `lastRun.finishedAt`: the `finishedAt` of the run's latest attempt; for a `cancelled` run
  with no attempt, the run's `updatedAt`.

---

## 3. Persistence (`packages/infrastructure`, migration `0001_schedules`)

### `schedules`

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `type` | enum `task_type` | no | |
| `payload` | jsonb | no | |
| `schedule_at` | timestamptz | yes | one-off |
| `cron_expr` | text | yes | recurring |
| `timezone` | text | yes | with `cron_expr` |
| `status` | enum `schedule_status` | no | |
| `max_attempts` | int | no | CHECK 1–10 |
| `timeout_ms` | int | no | CHECK 1000–300000 |
| `idempotency_key` | text | yes | UNIQUE |
| `request_fingerprint` | char(64) | yes | |
| `source` | text | yes | |
| `origin_correlation_id` | text | no | |
| `version` | int | no | |
| `created_at`, `updated_at` | timestamptz | no | |

**Constraints**:
- `CHECK ((schedule_at IS NULL) <> (cron_expr IS NULL))`;
- `CHECK ((cron_expr IS NULL) = (timezone IS NULL))`;
- `CHECK ((idempotency_key IS NULL) = (request_fingerprint IS NULL))`.

**Indexes**:
- `(created_at DESC, id DESC)`;
- `(status)`, `(type)`, `(source)`;
- the unique index on `idempotency_key`.

### `task_runs`

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `schedule_id` | uuid | no | FK → `schedules.id` (`ON DELETE RESTRICT`) |
| `scheduled_at` | timestamptz | no | |
| `next_attempt_at` | timestamptz | yes | |
| `status` | enum `run_status` | no | |
| `attempt_count` | int | no | default 0 in DDL; always written explicitly |
| `result` | jsonb | yes | |
| `last_error` | jsonb | yes | |
| `cancel_reason` | enum `cancel_reason` | yes | |
| `version` | int | no | |
| `created_at`, `updated_at` | timestamptz | no | |

**Constraints**:
- `UNIQUE (schedule_id, scheduled_at)` (Constitution III);
- `CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL))`.

**Indexes**:
- `(schedule_id, status, next_attempt_at)`;
- `(schedule_id, scheduled_at DESC, id DESC)`;
- `(status, next_attempt_at)`, for 003's due-run scans. It is created now because the column
  is new now.

### `run_attempts`

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | uuid | no | PK |
| `run_id` | uuid | no | FK → `task_runs.id` |
| `attempt_no` | int | no | |
| `correlation_id` | text | no | |
| `due_at`, `started_at` | timestamptz | no | |
| `finished_at` | timestamptz | yes | |
| `lag_ms` | int | yes | |
| `outcome` | enum `attempt_outcome` | no | |
| `error_code`, `error_message` | text | yes | |

**Constraint**: `UNIQUE (run_id, attempt_no)`.

**Mapping**:
- Prisma models never leave `infrastructure`. `schedule.mapper.ts` and `task-run.mapper.ts`
  convert rows to entities and back (Constitution I).
- Raw-SQL query results are mapped straight to read models.

---

## 4. Validation rules → requirement map

| Rule | Where | FR |
|---|---|---|
| Exactly one timing | contracts (union of `scheduleAt` / `cronExpr`), domain `Timing`, DB CHECK | FR-001 |
| `scheduleAt` > now | use case (`ScheduleInPastError`) | FR-002 |
| Cron: 5 fields, parseable, future occurrence; valid timezone | `CronCalculator` via use case; timezone also in contracts | FR-003 |
| Override ranges | contracts, domain `ExecutionSettings`, DB CHECK | FR-004 |
| Per-type payloads, unknown fields refused | contracts (complete); domain (invariants) | FR-009–FR-014 |
| Key and source format | contracts, domain value objects | FR-016 |
| Key uniqueness | DB UNIQUE + use-case race handling | FR-017, FR-022 |
| One run per schedule and planned time | DB UNIQUE | Constitution III |
| Conditional state writes | repository `save` (schedule version; open-run status) | FR-036 |
