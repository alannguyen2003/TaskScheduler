# Architecture — reference notes

> **Reference material — not an implementation spec.** This is the proposed design, used as input for `/speckit.plan`. Where a feature's `plan.md` decides differently, the plan wins and this file should be updated.
>
> The 1-page architecture deliverable is condensed from §1–§4, §6 and §12.

---

## 1. Overview

```mermaid
flowchart LR
  ext[External system] -- push --> api
  web[Web dashboard<br/>Vite + React] -- REST --> api
  api[apps/api<br/>NestJS HTTP] --> pg[(PostgreSQL<br/>source of truth)]
  api -- scheduleRun --> eng{{SchedulerPort}}
  eng -. bullmq .-> redis[(Redis)]
  eng -. db .-> pg
  worker[apps/worker<br/>engine consumer + executors] --> pg
  eng -- due run --> worker
  worker --> fs[/FILES_BASE_DIR, UPLOADS_DIR/]
  worker --> smtp[SMTP / Mailpit]
```

- **api** accepts commands (create, push, cancel, pause, resume, upload) and queries (list, detail, runs).
- **worker** consumes due runs from the active engine and executes them.
- **PostgreSQL** holds all state. The engine only knows *when* to deliver *which* run attempt.
- **Engine** is chosen globally with `SCHEDULER_ENGINE=bullmq|db`.

### Tech stack

| Area | Choice |
|---|---|
| Monorepo | pnpm workspaces, Node.js 22 LTS, TypeScript `strict` |
| API / worker framework | NestJS (only in `apps/api`, `apps/worker`) |
| Database | PostgreSQL + Prisma (only in `packages/infrastructure`) |
| Engines | BullMQ on Redis **and** a self-built DB-polling engine, both behind `SchedulerPort` |
| Validation / contracts | zod (`packages/contracts`) |
| Logging | Pino + AsyncLocalStorage (correlation id) |
| Email | Nodemailer; Mailpit in dev/test |
| Cron | `cron-parser` behind the `CronCalculator` port |
| Web | Vite + React + TypeScript, shadcn/ui + Tailwind, TanStack Query, TanStack Table, React Hook Form |
| Tests | Vitest everywhere (`unplugin-swc` for Nest decorators), Supertest, Testcontainers |
| Architecture lint | dependency-cruiser |
| Runtime | Docker Compose: `postgres`, `redis`, `mailpit`, `api`, `worker`, `web` |

### Repository layout

```
packages/
  domain/           @sta/domain          entities, value objects, domain services, domain errors
  application/      @sta/application     use cases, ports (interfaces + DI tokens), task executors
  infrastructure/   @sta/infrastructure  Prisma repos, scheduler adapters, mailer, fs, logger, clock
  contracts/        @sta/contracts       zod schemas + types for the HTTP API (shared with web)
apps/
  api/              NestJS HTTP: controllers, presenters, exception filter, health; composition root
  worker/           NestJS application context: engine + executors; composition root
  web/              Vite + React dashboard
tooling/
  arch/             architecture-rule fixtures (one per rule) + the test proving each rule fires
api-collection/     Bruno API collection (every endpoint)
specs/              Spec Kit features (NNN-name/)
docs/               reference notes
```

---

## 2. Clean Architecture layers

```mermaid
flowchart TB
  subgraph Outer["apps/api · apps/worker (composition roots, NestJS)"]
    subgraph Infra["packages/infrastructure (Prisma, BullMQ, DB poller, Nodemailer, fs, Pino)"]
      subgraph App["packages/application (use cases, ports, executors)"]
        Dom["packages/domain (entities, value objects, policies)"]
      end
    end
  end
  Contracts["packages/contracts (zod HTTP schemas)"] -.-> Outer
  Contracts -.-> Web["apps/web"]
```

Dependencies point inward only. `contracts` is a separate leaf shared by `apps/api` and `apps/web`, so HTTP shapes and the domain model can evolve independently. The rule is enforced by dependency-cruiser (`pnpm lint:arch`).

### Allowed imports

| Package | May import | Must never import |
|---|---|---|
| `domain` | nothing (pure TS) | any framework or library, `node:*`, `process.env`, `Date.now()` / `new Date()` |
| `application` | `domain` | NestJS, Prisma, BullMQ, Redis, Nodemailer, `node:fs`, `contracts`, `process.env` |
| `infrastructure` | `application`, `domain`, infrastructure libraries | `apps/*`, `contracts` |
| `contracts` | zod | `domain`, `application`, `infrastructure` |
| `apps/api`, `apps/worker` | everything (composition roots) | — |
| `apps/web` | `contracts` | any backend package |

Layer conventions:
- Entities expose behaviour (`run.start(now)`, `schedule.pause()`), and an invalid transition throws a `DomainError`.
- Use cases: one class each, a single `execute(input)` method, no framework decorators (wired via `useFactory`, §9).
- Ports are TS interfaces plus `Symbol` DI tokens in `application`.
- Prisma models never leave `infrastructure`; mappers convert them to domain entities.
- Controllers only parse (contracts schema) → map → call the use case → present. Only `apps/api` maps `DomainError` to HTTP.

### Where does this code go?

| Adding… | Put it in |
|---|---|
| a business rule, invariant, state transition, retry/backoff math | `domain` |
| a new operation the system offers | `application` use case |
| access to something external | port in `application` + adapter in `infrastructure` |
| an HTTP endpoint | controller in `apps/api` + schemas in `contracts` |
| a request/response shape | `contracts` |
| a new task type | payload VO (`domain`) + executor (`application`) + schema (`contracts`) + adapter if it needs a new external resource |
| a screen or UI behaviour | `apps/web/src/features/<feature>` |

### Mapping to the brief's layering (NFR01)

| Brief's term | This design |
|---|---|
| route / controller | `apps/api` controllers + presenters (presentation) |
| service | `application` use cases (+ `domain` for business rules) |
| repository | repository **port** in `application` + Prisma **adapter** in `infrastructure` |

---

## 3. Domain model (`packages/domain`)

### Entities and value objects

| Name | Kind | Notes |
|---|---|---|
| `Schedule` | entity (aggregate root) | type, payload, timing (one-off or cron), timezone, status, retry/timeout overrides, idempotency key + payload hash, version |
| `TaskRun` | entity | one execution of a schedule at a `scheduledAt`; status, attempt count, next attempt time, result, last error, version |
| `RunAttempt` | entity | one try of a run: `dueAt`, `startedAt`, `finishedAt`, `lagMs`, outcome, error, correlation id |
| `TaskType` | enum | `FILE_READ`, `FILE_IMPORT`, `FORM_FILL`, `EMAIL` |
| `TaskPayload` | VO (union by type) | validated invariants per type (e.g. relative path, 1..20 files, ≥1 recipient) |
| `Timing` | VO | `{ kind: 'once', at }` or `{ kind: 'cron', expr, timezone }` |
| `IdempotencyKey` | VO | non-empty, bounded length, charset-restricted |
| `RetryPolicy` | domain service | `maxAttempts`, `baseDelayMs`, `maxDelayMs`; `nextDelay(attempt)` = exponential backoff with jitter (randomness injected) |
| `TaskError` | VO | `{ code, message, retryable }` — produced by executors, consumed by the failure flow |
| `DomainError` | error hierarchy | `InvalidStateTransition`, `ScheduleNotFound`, `IdempotencyConflict`, `InvalidPayload`, … each with a stable `code` |

Entities expose behaviour, not setters. Time is always passed in (`run.start(now)`).

### Run state machine

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> running: start
  pending --> cancelled: cancel / late cron resume (PAUSED) / overlap skip / misfire skip
  running --> success: succeed
  running --> retrying: retryable failure (incl. timeout, stalled), attempts left
  running --> failed: permanent failure or attempts exhausted
  running --> cancelled: retryable failure after the schedule was cancelled (USER_CANCELLED)
  retrying --> running: start (next attempt)
  retrying --> retrying: postponed while another run of the schedule is running
  retrying --> cancelled: cancel
  success --> [*]
  failed --> [*]
  cancelled --> [*]
```

### Schedule state machine

```mermaid
stateDiagram-v2
  [*] --> active
  active --> paused: pause
  paused --> active: resume
  active --> cancelled: cancel
  paused --> cancelled: cancel
  active --> completed: one-off run reached success/failed
  paused --> completed: one-off run reached success/failed
  cancelled --> [*]
  completed --> [*]
```

Any other transition throws `InvalidStateTransition` (→ HTTP 409).

Notes from `specs/003-scheduler-engine` (research R20):
- A paused one-off schedule whose run ends (success, or failure with no retry left) becomes `completed`.
- A retryable failure that arrives after the schedule was cancelled ends the run as `cancelled` (`USER_CANCELLED`). The attempt is kept.
- An attempt can end as `success`, `failed`, `timeout` or `stalled`. `stalled` (`RUN_STALLED`, retryable) is set by stalled-run recovery when the attempt's worker was lost.
- The `Schedule` aggregate makes every execution decision: `beginAttempt`, `finishAttempt`, `recoverStalled` and `ensureNextOccurrence`. Use cases only load, decide, save and hand off.

---

## 4. Application layer (`packages/application`)

### Use cases

| Use case | Called by | Purpose |
|---|---|---|
| `CreateSchedule` | api | create schedule + first run, hand it to the engine |
| `PushSchedule` | api | same as create, idempotency key required, records `source` |
| `ListSchedules` / `GetSchedule` / `ListRuns` | api | queries (filter, paginate, include attempts) |
| `CancelSchedule` / `PauseSchedule` / `ResumeSchedule` | api | lifecycle commands |
| `UploadFiles` | api | store uploaded files, return file references |
| `ExecuteRun` | worker (engine delivery handler) | claim the run, run the executor under the timeout, record the outcome, hand off a retry or the next occurrence |
| `RecoverStalledRuns` | worker (periodic) | end attempts still `running` past timeout + `STALL_GRACE_MS` as `stalled`, then the normal failure rules apply |
| `ResyncScheduler` | worker (startup + periodic) | hand off again open runs due within the lookahead; repair recurring schedules with no pending run |

The failure handling and next-occurrence planning are not separate use cases (003): they are decisions of the `Schedule` aggregate (`finishAttempt`, `beginAttempt`, `ensureNextOccurrence`). Each use case runs them through one load → decide → version-guarded save loop.

### Ports

| Port | Adapter(s) in `infrastructure` |
|---|---|
| `ScheduleRepository` (aggregate: schedule + open runs; one transaction per write, attempts included), `ScheduleQueries` (read models), `ExecutionQueries` (candidates for resync and stalled recovery, 003) | Prisma; in-memory (tests) |
| `UploadedFileRepository`, `ImportedRecordRepository` | Prisma; in-memory (tests) |
| `UnitOfWork` | deferred: added only if a feature needs cross-aggregate transactions (`specs/002-schedule-api`, research R6) |
| `Hasher` | `node:crypto` SHA-256 (idempotency request fingerprint) |
| `SchedulerPort` (producer), `SchedulerEngine` (adds the consumer half and `check`) | `BullMqScheduler`, `DbPollingScheduler` |
| `TaskExecutorRegistry` | built in the composition root from the four executors |
| `CronCalculator` | `cron-parser` |
| `Clock` | system clock; `FakeClock` (tests) |
| `IdGenerator` | UUID v7 |
| `Random` | `Math.random`; seeded (tests) — used for jitter |
| `FileStore` (reads, worker) | `LocalFileStore`: sandboxed reads of `FILES_BASE_DIR` and `UPLOADS_DIR`; in-memory (tests) |
| `UploadStore` (writes, api) | `LocalUploadStore`: commits multer's temp file to `<UPLOADS_DIR>/<ref>`, read-only |
| `FileRefGenerator` | `upl_` + 128 random bits |
| `ImportParser` | `CsvJsonImportParser`: CSV (`csv-parse`) + JSON; the format is resolved in the domain |
| `Mailer` | Nodemailer (SMTP / Mailpit) |
| `Logger`, `RequestContext` | Pino + AsyncLocalStorage |

### Task executors

```ts
interface TaskExecutor<P> {
  readonly type: TaskType;
  execute(payload: P, ctx: { signal: AbortSignal; runId: string; attempt: number }): Promise<TaskResult>;
}
```

Executors live in `application` and use ports only. They throw/return `TaskError` with `retryable` set: e.g. SMTP connection error → retryable; file not found, parse error, missing template field → permanent.

| Executor | Ports | Result |
|---|---|---|
| `FileReadExecutor` | `FileStore` | `{ path, sizeBytes, mimeType, lineCount, sha256, preview }` |
| `FileImportExecutor` | `FileStore`, `UploadedFileRepository`, `ImportParser`, `ImportedRecordRepository` | `{ total, succeeded, failed, rowsImported, files: [{ ref, status, rows?, error? }] }` |
| `FormFillExecutor` | none: template checks and rendering are pure domain functions | `{ output }` — or permanent error listing missing/invalid fields |
| `EmailExecutor` | `Mailer` | `{ messageId, accepted, rejected }` |

Deviations from the first version of these notes (`specs/004-task-handlers`, research R18): `FileStorage` is split into `FileStore` (reads) and `UploadStore` (writes), because the api and the worker need disjoint halves. `FileParser` is named `ImportParser`, after its only use. `TemplateRenderer` is not a port: rendering touches no external resource, so it lives in the domain. `UploadFiles` (`POST /api/files`) is the api's use case over `UploadStore`, `UploadedFileRepository` and `FileRefGenerator`.

---

## 5. Data model (PostgreSQL, Prisma)

| Table | Key columns | Constraints / notes |
|---|---|---|
| `schedules` | `id`, `type`, `payload jsonb`, `schedule_at`, `cron_expr`, `timezone`, `status`, `idempotency_key`, `payload_hash`, `source`, `max_attempts`, `timeout_ms`, `origin_correlation_id`, `version`, timestamps | `UNIQUE(idempotency_key)`; CHECK exactly one of `schedule_at` / `cron_expr` |
| `task_runs` | `id`, `schedule_id`, `scheduled_at`, `status`, `attempt_count`, `next_attempt_at`, `result jsonb`, `last_error jsonb`, `cancel_reason`, `version`, timestamps | `UNIQUE(schedule_id, scheduled_at)`; index `(status, next_attempt_at)` |
| `run_attempts` | `id`, `run_id`, `attempt_no`, `correlation_id`, `due_at`, `started_at`, `finished_at`, `lag_ms`, `outcome`, `error_code`, `error_message` | `UNIQUE(run_id, attempt_no)` |
| `uploaded_files` | `id` (the reference `upl_…`, also the stored file name), `original_name`, `size_bytes`, `mime_type`, `sha256`, `created_at` | CHECK `id` matches `^upl_[0-9a-f]{32}$`, `size_bytes ≥ 0`. No `stored_path`: the stored name is the reference (004 FR-016) |
| `imported_records` | `id bigint` identity, `run_id`, `attempt_no`, `source_file`, `row_number`, `dataset`, `data jsonb` | `UNIQUE(run_id, source_file, row_number)`; FK `run_id` → `task_runs` (restrict); CHECK `attempt_no ≥ 1`, `row_number ≥ 1`. Rows of one attempt replace any earlier attempt's (004 FR-024) |
| `scheduler_jobs` | `id`, `run_id`, `attempt_no`, `due_at`, `locked_by`, `locked_until`, `created_at` | **DB engine only**; `UNIQUE(run_id, attempt_no)`; index `(due_at)` |

Optimistic concurrency: `version` is incremented on every state change; updates use `WHERE id = $1 AND version = $2`.

---

## 6. Scheduling engines

### Port

```ts
interface ScheduledDelivery { runId: string; attempt: number; dueAt: Date; correlationId: string }

// producer — injected wherever runs are handed off (api and worker)
interface SchedulerPort {
  scheduleRun(d: ScheduledDelivery): Promise<void>;   // upsert per (runId, attempt): same dueAt → no-op, new dueAt → replaces
  unscheduleRun(runId: string): Promise<void>;        // best effort; ignores in-flight
}

// engine — the composition roots bind one per SCHEDULER_ENGINE; only the worker consumes
interface SchedulerEngine extends SchedulerPort {
  readonly name: "bullmq" | "db";
  start(handler: (d: ScheduledDelivery) => Promise<void>): Promise<void>; // resolve = handled, reject = redeliver later
  stop(options: { drainMs: number }): Promise<void>;  // stop intake, drain in-flight up to drainMs
  check(signal: AbortSignal): Promise<void>;          // readiness, same shape as a HealthIndicator
}
```

003 split the port in two (research R2, R20): the api only ever produces, so it depends on `SchedulerPort`. `check` reuses the 001 readiness shape instead of a separate `health()` result.

The producer half (`scheduleRun`, `unscheduleRun`) ships in 002, with obligations in
`specs/002-schedule-api/contracts/scheduler-port.md`. The consumer half ships in 003. The
replace semantics exist because resuming a paused schedule may hand off a held run again
with a new due time.

The engine guarantees **at-least-once, on-time delivery**. Exactly-once *execution* comes from the domain guard (§7, step 2), so both engines can be simple.

### BullMQ adapter

- Queue `task-runs`. `scheduleRun` → `queue.add('run', delivery, { jobId: \`${runId}-a${attempt}\`, delay: max(0, dueAt − now), attempts: 1, removeOnComplete: true, removeOnFail: true })`.
  - A fixed `jobId` makes re-scheduling the same attempt with the same `dueAt` a no-op. Any change of `dueAt` removes the job and adds it again (003 research R11), the same path for delayed and waiting jobs. An `active` job is left alone. Each attempt gets its own id. Custom ids avoid `:`.
- `unscheduleRun` → remove the run's jobs that are not active.
- Consumer: a `Worker` on `task-runs` with `concurrency: WORKER_CONCURRENCY`. A rejected handler moves the job back to delayed for 5 s. Stalled jobs are re-delivered by BullMQ, and the domain guard absorbs duplicates.
- `stop` → pause intake, wait for in-flight handlers up to `drainMs`, then force-close (cut-off jobs come back after their lock expires). `check` → Redis `PING` on the producer connection.
- Retries and cron are **not** delegated to BullMQ (`attempts: 1`, no job schedulers): the domain owns them so both engines behave the same.

### DB-polling adapter (self-built)

- `scheduleRun` → `INSERT INTO scheduler_jobs … ON CONFLICT (run_id, attempt_no) DO UPDATE SET due_at = EXCLUDED.due_at` (replace semantics; a row leased right now is left alone).
- `unscheduleRun` → delete unlocked rows for the run.
- Consumer loop every `DB_POLL_INTERVAL_MS`, capped by free concurrency slots:

```sql
WITH due AS (
  SELECT id FROM scheduler_jobs
  WHERE due_at <= $now AND (locked_until IS NULL OR locked_until < $now)
  ORDER BY due_at
  LIMIT $limit
  FOR UPDATE SKIP LOCKED
)
UPDATE scheduler_jobs j
SET locked_by = $consumer, locked_until = $leaseEnd
FROM due WHERE j.id = due.id
RETURNING j.*;
```

`$now` and `$leaseEnd` come from the application `Clock`, not from SQL `now()` (003 research R12): every time in the database is written by the application, as in 002.

- After `onDue` resolves (success or handled failure) → delete the row. If the worker dies, the lease expires and the job is re-delivered.
- `stop` → stop polling, wait for in-flight handlers up to `drainMs`; cut-off rows keep their lease and come back when it ends. `check` → `SELECT 1`.
- Trade-off: precision is bounded by the poll interval (~1 s), and it adds load on Postgres. In return there are no extra moving parts, and it is fully explainable.

### Switching engines

`SCHEDULER_ENGINE` is read once at startup. Because PostgreSQL is the source of truth, `ResyncScheduler` on worker start hands every open run of an active schedule that is due within the lookahead (2 × `RESYNC_INTERVAL_MS`) to the newly active engine. Runs due later are handed off by a later pass, still at least one interval early. Switching engines loses no work.

### Engine contract suite (runs against both adapters)

1. Delivers at or after `dueAt`, within tolerance (BullMQ ~100 ms, DB ~poll interval).
2. Never delivers before `dueAt`.
3. `scheduleRun` twice for the same `(runId, attempt)` → one delivery.
   With a different `dueAt`, the delivery happens at the new time only.
4. `unscheduleRun` before due → no delivery. A later `scheduleRun` for the run makes it
   deliverable again.
5. Two consumers → each delivery handled by exactly one consumer under normal operation.
6. A consumer crash mid-delivery → re-delivery after lease/stall timeout.
7. `stop()` waits for in-flight deliveries.
8. Scheduled deliveries survive a process restart.

The full suite (E1–E13 in `specs/003-scheduler-engine/contracts/scheduler-engine.md`) also covers redelivery after a rejected handler, the drain limit on `stop`, `check`, and backing-store outages. It runs against both adapters.

---

## 7. Key flows

### Create / push

1. Controller parses the body with the `contracts` schema (400 on failure) and maps it to use-case input.
2. `PushSchedule`/`CreateSchedule`: if an idempotency key exists → same `payload_hash` returns the existing schedule; different hash → `IdempotencyConflict` (409).
3. `ScheduleRepository.insert` (one transaction): insert the schedule and its first run (`scheduledAt` = `scheduleAt` or the cron's next fire after now).
4. After commit → `scheduler.scheduleRun({ runId, attempt: 1, dueAt })`. If this call fails, the run is still `pending` in the DB and `ResyncScheduler` will submit it later (eventual consistency, no lost tasks).
5. Response `201` (create) / `202` (push); replays return `200` with header `Idempotent-Replayed: true`.

### Execute

1. Engine calls `onDue(delivery)` → `ExecuteRun`.
2. **Pre-checks**: load the run; if the schedule is not `active` or the run is not `pending`/`retrying`, ack and skip.
3. **Overlap**: if another run of the same recurring schedule is `running`, a first attempt is cancelled (reason `OVERLAP_SKIPPED`) and the next occurrence is planned. A retry is not dropped: it is postponed by its backoff and handed off again (003 clarification 1). There is no `OVERLAP_POLICY` setting; overlapping occurrences are always skipped.
   **Misfire**: a recurring first attempt that starts later than `MISFIRE_THRESHOLD_MS` after its time is skipped (`MISFIRE_SKIPPED`) under `MISFIRE_POLICY=skip`, and runs under `fire_once`. This is checked only here, at start time (003 clarification 2).
4. **Guard**: compare-and-set the status to `running` (`version` check). Losing the race → skip quietly.
5. Record the `RunAttempt` start with a new correlation id; `lagMs = startedAt − dueAt`. Cron schedule and first attempt → `MaterializeNextRun` now, so a long run doesn't delay the next fire.
6. Look up the executor by type; run it with `AbortSignal.timeout(timeoutMs)`.
7. Success → `run.succeed(result)`; attempt outcome `success`; a one-off schedule → `completed`.
8. Error/timeout → `HandleRunFailure`.
9. Every finish write is conditional on `status = running` and the attempt number. A late finisher (e.g. after stall recovery) is discarded and logged.

### Failure and retry

- `retryable && attemptCount < maxAttempts` → `run.markRetrying(nextAttemptAt = now + RetryPolicy.nextDelay(attempt))` → `scheduleRun({ attempt: attempt + 1, dueAt: nextAttemptAt })`.
- Otherwise → `run.fail(error)`; a one-off schedule → `completed`.
- Timeout → `TaskError { code: 'TASK_TIMEOUT', retryable: true }`.
- A retryable failure while the schedule is paused keeps the run `retrying` but holds it (no hand-off until resume). If the schedule was cancelled meanwhile, the run becomes `cancelled` (`USER_CANCELLED`) and the attempt is kept (003 clarification 4).

### Cancel / pause / resume

- **Cancel** (`active`|`paused` → `cancelled`): cancel `pending`/`retrying` runs, `unscheduleRun`. A `running` run finishes normally.
- **Pause** (`active` → `paused`): `pending`/`retrying` runs are *held*: their status is
  unchanged, and `unscheduleRun` withdraws them. A delivery that still arrives is a no-op,
  because the schedule is not `active`.
- **Resume** (`paused` → `active`), for each held run:
  - time still ahead → `scheduleRun` again with the same `dueAt`;
  - one-off, time passed → due now (same run, `scheduledAt` unchanged);
  - cron `pending` run, time passed → cancel it (reason `PAUSED`) and create the next
    occurrence after now, in one transaction.

  This was decided in `specs/002-schedule-api` (clarification 2026-12-04). It respects
  `UNIQUE(scheduleId, scheduledAt)`, which a cancel-on-pause design would violate on an early
  resume.

### Recovery, resync and misfire (worker, periodic)

- `RecoverStalledRuns` every `RESYNC_INTERVAL_MS`: a run `running` longer than `timeout + STALL_GRACE_MS` → failed attempt `RUN_STALLED` (retryable) → failure flow.
- `ResyncScheduler` on startup (in the background, delivery is not blocked) and every `RESYNC_INTERVAL_MS`:
  - hands off again the `pending`/`retrying` runs of active schedules due within 2 × `RESYNC_INTERVAL_MS`, paged by run id (idempotent);
  - repairs active recurring schedules that have no `pending` run by planning their next occurrence.
- Misfire is not applied here but at start time (§7 Execute, step 3). Because only one future run per cron schedule exists at a time, a long outage collapses into a single catch-up run.

### Graceful shutdown

On `SIGTERM`: api stops accepting requests and drains. The worker (003 research R13):
1. `engine.stop({ drainMs: SHUTDOWN_GRACE_MS })`: no new intake; in-flight attempts may finish until the limit;
2. stops the periodic jobs (a running pass finishes);
3. stops the heartbeat;
4. closes the DB/Redis connections.

The forced exit fires only at `SHUTDOWN_GRACE_MS` + 5 s, so a drain that uses up its time still exits 0. Attempts cut off stay `running`, and stalled recovery picks them up later. The worker's `SHUTDOWN_GRACE_MS` default is 30 s (the api keeps 10 s), and compose gives the worker `stop_grace_period: 40s`.

---

## 8. Cross-cutting concerns

### Correlation id and logging (NFR02)

- api middleware reads `X-Correlation-Id` or generates one, stores it in AsyncLocalStorage, and echoes it in the response header.
- The id is saved on the schedule as `origin_correlation_id` and passed in every `ScheduledDelivery`.
- Every run attempt gets its own `correlationId`. Worker logs carry both `correlationId` and `originCorrelationId`, so one push can be traced api → engine → worker.
- Pino JSON logs, always with: `correlationId`, `scheduleId`, `runId`, `attempt`, `engine`, `event` (e.g. `run.started`, `run.retry_scheduled`, `email.sent`).

### Errors (NFR03)

- A global Nest exception filter maps `DomainError.code` to an HTTP status and the error envelope (`docs/api-contract.md`). Unknown errors → `500 INTERNAL_ERROR`, logged with stack, never leaked.
- Worker: every delivery is wrapped; executor errors become `TaskError`; nothing propagates to crash the process. `unhandledRejection`/`uncaughtException` are logged, then the process exits gracefully.

### Security

- `FileStore` resolves a relative path inside its area and rejects anything outside it (traversal, absolute paths, links out of the area, checked on the real path).
- Uploads are stored under a random reference, never under the client's name, and made read-only.
- Upload limits: `MAX_UPLOAD_MB`, `MAX_IMPORT_FILES`, extension/MIME allow-list (`.csv`, `.json`, `.txt`).
- Email: recipients validated, count capped; Mailpit in dev/test.
- No secrets in the repo; `.env.example` documents every variable.

### Configuration (validated with zod at startup; invalid config → fail fast)

| Variable | Default |
|---|---|
| `PORT` | `3000` |
| `DATABASE_URL`, `REDIS_URL` | — |
| `SCHEDULER_ENGINE` | `bullmq` (`bullmq`\|`db`) |
| `WORKER_CONCURRENCY` | `5` |
| `DB_POLL_INTERVAL_MS`, `DB_LEASE_MS` | `1000`, `60000` |
| `RETRY_MAX_ATTEMPTS`, `RETRY_BASE_DELAY_MS`, `RETRY_MAX_DELAY_MS` | `3`, `2000`, `60000` |
| `TIMEOUT_FILE_READ_MS`, `TIMEOUT_FILE_IMPORT_MS`, `TIMEOUT_FORM_FILL_MS`, `TIMEOUT_EMAIL_MS` | `10000`, `60000`, `5000`, `15000` |
| `STALL_GRACE_MS`, `RESYNC_INTERVAL_MS` | `30000`, `60000` |
| `MISFIRE_POLICY`, `MISFIRE_THRESHOLD_MS` | `fire_once`, `60000` |
| `DEFAULT_TIMEZONE` | `Asia/Ho_Chi_Minh` |
| `FILES_BASE_DIR`, `UPLOADS_DIR` | `/data/files`, `/data/uploads`. In compose, `FILES_BASE_DIR` is a read-only bind mount of `samples/files` on the worker (least privilege, sample files ready to read); `UPLOADS_DIR` is the named `uploads` volume shared by api (writes) and worker (reads) |
| `MAX_UPLOAD_MB`, `MAX_IMPORT_FILES` | `10`, `20` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` | `localhost` (compose sets `mailpit`), `1025`, `scheduler@local.test`. Outside production `SMTP_HOST` must be local |
| `LOG_LEVEL` | `info` |
| `SHUTDOWN_GRACE_MS` | api `10000`, worker `30000` |

Each variable is introduced by the feature that first reads it. The authoritative list per
feature is in `specs/NNN-*/contracts/configuration.md`. `CORS_ORIGIN` is not used: the web app
reaches the API same-origin, through the Vite dev proxy and through nginx in compose
(`specs/001-foundation`, research R13).

### Health

- `GET /health` → process alive (no dependency checks).
- `GET /ready` → DB reachable **and** the active engine's `check` (Redis `PING` for `bullmq`, `SELECT 1` for `db`). `503` otherwise.

---

## 9. Composition root (NestJS DI)

Use cases are plain classes; Nest wires them by token in the composition root:

```ts
// apps/api/src/composition/scheduling.module.ts (sketch)
{
  provide: SCHEDULER_PORT,
  inject: [AppConfig, PrismaService, REDIS],
  useFactory: (cfg, prisma, redis) =>
    cfg.schedulerEngine === 'bullmq'
      ? new BullMqScheduler(redis, cfg)
      : new DbPollingScheduler(prisma, cfg),
},
{
  provide: CreateSchedule,
  inject: [SCHEDULE_REPOSITORY, UNIT_OF_WORK, SCHEDULER_PORT, CRON_CALCULATOR, CLOCK, ID_GENERATOR],
  useFactory: (...deps) => new CreateSchedule(...deps),
},
```

`apps/worker` uses `NestFactory.createApplicationContext` (no HTTP), registers the same infrastructure, the executor registry, `ExecuteRun`, and the periodic jobs, then calls `scheduler.start(d => executeRun.execute(d))`.

---

## 10. Frontend (`apps/web`)

Feature-based; HTTP isolated in `services/`; server state via TanStack Query; UI via shadcn/ui.

```
src/
  app/          providers, router, layout
  features/     schedules-list/, schedule-detail/, create-schedule/, push-simulator/
                each: components/, hooks/, pages/ (+ lib/ for pure logic)
  services/     http-client.ts + one module per resource (schedules, files, cron)
  shared/       ui/ (shadcn components), lib/, hooks/,
                schedule-form/ (fields, values model, toRequest, resolver; used by create and push)
```

Routes: `/` → `/schedules` (list), `/schedules/new` (create, declared before `:id`),
`/schedules/:id` (detail, `?runsPage=`), `/push-simulator`. The list's filters, sort and page
live in the address (`specs/005-web-dashboard/contracts/web-ui.md`).

- Cross-feature code moves to `shared/` only when it is actually shared.
- The single http client sets the base URL and `X-Correlation-Id`, and normalises errors to `ApiError`. Components and pages never call `fetch`/axios; feature hooks call services through TanStack Query, with keys from a key factory.
- Forms use React Hook Form + zod schemas from `@sta/contracts`. Times are shown in the browser's timezone and sent as ISO-8601 UTC.

| Feature | Screen | Data |
|---|---|---|
| `schedules-list` | table with filters (status, type, last-run status), pagination, status badges | `GET /api/schedules` |
| `schedule-detail` | schedule info (cron description from the preview endpoint), runs table with expandable attempts (due/start/lag/outcome/error), result viewer, Cancel/Pause/Resume | `GET /api/schedules/:id`, `GET /api/schedules/:id/runs`, `GET /api/cron-preview` |
| `create-schedule` | type selector → type-specific fields; once (date-time picker) vs recurring (cron input + description + next 5 fires from the preview endpoint); file upload for import; one idempotency key per form | `POST /api/files`, `GET /api/cron-preview`, `POST /api/schedules` |
| `push-simulator` | send the same push 1–20 times with one idempotency key, one after another or all at once; results in sending order with a verdict | `POST /api/schedules/push` |

Fetch policy (fetch only when needed): no fetching in `useEffect`; dependent queries gated with `enabled`; `staleTime` ~10 s, no focus refetch; mutations invalidate `schedules.detail(id)` and `schedules.lists()` only.

Polling (005, research R9), for the list (rows on the current page) and the detail screen (latest runs plus the shown runs page):
- every 3 s **only** while work is in progress: a run is `running`, or a `pending`/`retrying` run is due (`nextAttemptAt ?? scheduledAt ≤ now`). A pending run that is not yet due does not count, or an always-pending cron run would poll forever;
- otherwise a single wake-up just after the earliest future due time (+1 s, capped at 1 h), then nothing;
- never while the tab is hidden (`refetchIntervalInBackground: false`).

---

## 11. Testing strategy

| Level | Scope | Tooling |
|---|---|---|
| Unit — domain | state machines, `RetryPolicy`, payload VOs, timing | Vitest |
| Unit — application | every use case with in-memory ports, `FakeClock`, seeded `Random` | Vitest |
| Contract | repository ports (in-memory vs Prisma); `SchedulerPort` (BullMQ vs DB) | Vitest + Testcontainers |
| Integration | Prisma repos, `FileStorage` sandbox, Mailer → Mailpit | Testcontainers |
| E2E / smoke | create → run → success per task type; retry → failed; push same key ×N; cancel/pause/resume; two workers, no duplicate execution | Supertest + compose stack |
| Web | service modules (mocked `fetch`), the form resolver and request mapping, every screen's behaviour; polling and debounce with fake timers. No browser e2e (005 research R14) | Vitest + Testing Library (jsdom) |

---

## 12. Trade-offs

| Decision | Benefit | Cost |
|---|---|---|
| Clean Architecture with per-layer packages | dependency rule enforced by the build; domain testable without infrastructure; engines swappable | more files and mapping code; slower start |
| DB as source of truth, engine only delivers | engines interchangeable; no lost work on crash or engine switch | an extra resync loop; eventual consistency between commit and enqueue |
| Domain-owned retry/cron instead of BullMQ built-ins | identical behaviour across engines; fully tested with `FakeClock` | reimplements features BullMQ already has |
| At-least-once delivery + CAS guard | simple engines; duplicates harmless | every state write must be conditional |
| DB-polling engine | no extra infrastructure; transparent | ~1 s precision; polling load on Postgres |
| Materialize one future cron run at a time | outages collapse to one catch-up run; unique constraint blocks duplicates | next run created only when the current one starts |
