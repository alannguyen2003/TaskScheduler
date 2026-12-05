# Data Model: Scheduler Engine (003)

Entities, ports and tables added or changed by this feature. Everything not mentioned is
unchanged from `specs/002-schedule-api/data-model.md`. Decisions are referenced as R-n
([research.md](./research.md)).

---

## 1. Domain (`packages/domain`)

### 1.1 Run state machine (`TaskRun`)

```mermaid
stateDiagram-v2
  [*] --> pending: plan
  pending --> running: start (attempt 1)
  pending --> cancelled: cancel (USER_CANCELLED, PAUSED, OVERLAP_SKIPPED, MISFIRE_SKIPPED)
  running --> success: succeed
  running --> retrying: scheduleRetry (retryable, attempts left)
  running --> failed: fail (permanent, or attempts exhausted)
  retrying --> running: start (attempt n+1)
  retrying --> retrying: postpone (overlap) / dueNow (late resume)
  retrying --> cancelled: cancel (USER_CANCELLED)
  success --> [*]
  failed --> [*]
  cancelled --> [*]
```

| Method (new unless noted) | From | To | Effect on fields |
|---|---|---|---|
| `start(attemptNo, now)` | `pending` (n = 1), `retrying` (n = count + 1) | `running` | `attemptCount = n`, `nextAttemptAt = null` |
| `succeed(result, now)` | `running` | `success` | `result`, `lastError` unchanged, `nextAttemptAt = null` |
| `scheduleRetry(error, at, now)` | `running` | `retrying` | `lastError = error`, `nextAttemptAt = at` |
| `fail(error, now)` | `running` | `failed` | `lastError = error`, `nextAttemptAt = null` |
| `postpone(at, now)` | `retrying` | `retrying` | `nextAttemptAt = at`; count unchanged |
| `cancel(reason, now)` (002) | `pending`, `retrying` | `cancelled` | unchanged |
| `dueNow(now)` (002) | `pending`, `retrying` | same | unchanged |

Any other call throws `InvalidStateTransitionError` (the `LifecycleAction` union gains
`start`, `succeed`, `scheduleRetry`, `fail` and `postpone`). Every method bumps the run
`version` and sets `updatedAt`.

New getters: `isRunning`, `isLive` (`pending`, `retrying` or `running`), `lastError`.

### 1.2 Schedule state machine

```mermaid
stateDiagram-v2
  [*] --> active
  active --> paused: pause
  paused --> active: resume
  active --> cancelled: cancel
  paused --> cancelled: cancel
  active --> completed: one-off run ended (success / failed)
  paused --> completed: one-off run ended (success / failed)  %% new in 003
  cancelled --> [*]
  completed --> [*]
```

`completed` is reached only through execution, and only for one-off schedules. A `cancelled`
schedule stays `cancelled` when its last run ends.

### 1.3 `Schedule` aggregate: live runs and execution decisions

- **Live runs**: `rehydrate(props, runs)` keeps runs that are `pending`, `retrying` or
  `running` (002 kept only the first two). Lifecycle methods (`pause`, `resume`, `cancel`) act
  only on the open subset (`pending`/`retrying`), exactly as in 002. A `running` run is never
  touched by them. `openRuns` keeps its 002 meaning, and a new `runningRun` getter returns the
  running run or `null`. At most one exists (FR-009).
- **Version**: every execution decision returns a change, and saving any non-empty change bumps
  the schedule `version` (R3). `updatedAt` changes only when `status` changes.

```ts
interface ExecutionPolicy {
  readonly misfirePolicy: "fire_once" | "skip";
  readonly misfireThresholdMs: number;
  readonly retryBaseDelayMs: number;
  readonly retryMaxDelayMs: number;
}

interface NextOccurrence { readonly at: Date; readonly runId: string }   // computed by the use case (R7)

// ---- start of an attempt (FR-008–FR-013) ----
beginAttempt(input: {
  runId: string; attempt: number; deliveryDueAt: Date; now: Date;
  policy: ExecutionPolicy; next: NextOccurrence | null;   // null for one-off schedules
  attemptId: string; correlationId: string; random: number;  // random ∈ [0,1), used only by postpone
}): BeginAttemptDecision

type BeginAttemptDecision =
  | { kind: "skip"; reason: SkipReason; change: EMPTY }
  | { kind: "postponed"; at: Date; change: ScheduleChange }          // toHandOff: [run]
  | { kind: "cancelled"; reason: "OVERLAP_SKIPPED" | "MISFIRE_SKIPPED"; change: ScheduleChange } // + next run
  | { kind: "claimed"; attempt: RunAttempt; change: ScheduleChange }; // + next run for cron attempt 1

type SkipReason =
  | "schedule_not_active" | "run_not_open" | "attempt_mismatch" | "stale_delivery";

// ---- end of an attempt (FR-015–FR-020) ----
finishAttempt(input: {
  // The running attempt as the caller holds it (the claim's record, or the stored row for stall
  // recovery): attempts are not part of the aggregate. It names the run and the attempt number.
  attempt: AttemptRecord; now: Date; policy: ExecutionPolicy; random: number;
  outcome:
    | { kind: "success"; result: JsonValue }
    | { kind: "failed" | "timeout"; error: RunError };
}): FinishDecision     // { kind: "finished" | "late"; change }

// ---- stalled recovery (FR-025) ----
recoverStalled(input: { attempt; now; policy; random }): FinishDecision
  // = finishAttempt with outcome "stalled" and RUN_STALLED (retryable)

// ---- resync repair (FR-028) ----
ensureNextOccurrence(input: { now: Date; next: NextOccurrence }): ScheduleChange  // empty unless active cron without pending
```

**`beginAttempt` rules, in order**:

| # | Check | Result |
|---|---|---|
| 1 | schedule `status ≠ active` | `skip(schedule_not_active)` |
| 2 | run not `pending`/`retrying` | `skip(run_not_open)` |
| 3 | `attempt ≠ run.attemptCount + 1` | `skip(attempt_mismatch)` |
| 4 | `deliveryDueAt < run.nextAttemptAt` | `skip(stale_delivery)` (a replaced or postponed hand-off) |
| 5 | cron, and another run is `running`, and attempt 1 | `cancelled(OVERLAP_SKIPPED)`, plus the next occurrence |
| 6 | cron, and another run is `running`, and attempt > 1 | `postponed(now + backoff(attemptCount, random))` |
| 7 | attempt 1, `now − scheduledAt > threshold`, `skip` policy, cron | `cancelled(MISFIRE_SKIPPED)`, plus the next occurrence |
| 8 | otherwise | `claimed`: `run.start`, a new `RunAttempt` (`outcome: running`), plus the next occurrence if cron and attempt 1 |

"Plus the next occurrence" means a new `pending` run at `next.at`, unless a live run already
has that planned time (FR-022 no-op).

**`finishAttempt` rules** (only if the run is `running` with `attemptCount = attemptNo`,
otherwise `late` with an empty change):

| Outcome | Retryable and `attemptCount < maxAttempts` | Schedule status | Run | Schedule | Hand off |
|---|---|---|---|---|---|
| success | — | any | `success` | one-off & (`active`\|`paused`) → `completed` | — |
| failure | no | any | `failed` | one-off & (`active`\|`paused`) → `completed` | — |
| failure | yes | `active` | `retrying` at `now + backoff(n)` | unchanged | the run, attempt n+1 |
| failure | yes | `paused` | `retrying` at `now + backoff(n)` | unchanged | — (held) |
| failure | yes | `cancelled` | `retrying` → `cancelled` (`USER_CANCELLED`) | unchanged | — |
| failure | yes | `completed` | not reachable (a `completed` schedule has no live runs) | — | — |

The attempt record is finished in the same change: `finishedAt = now`, outcome `success`,
`failed`, `timeout` or `stalled`, plus `errorCode` and `errorMessage` on failure.

### 1.4 `ScheduleChange` (extended)

```ts
interface ScheduleChange {
  readonly updatedRuns: readonly TaskRun[];      // 002
  readonly newRuns: readonly TaskRun[];          // 002
  readonly toHandOff: readonly TaskRun[];        // 002
  readonly toWithdraw: readonly TaskRun[];       // 002
  readonly newAttempts?: readonly AttemptRecord[];      // new: inserted
  readonly finishedAttempts?: readonly AttemptRecord[]; // new: updated (outcome, finishedAt, error)
}
```

The two attempt lists are **optional** (absent = empty), so 002's lifecycle changes and the 002
tests that compare whole changes keep their shape. `ScheduleChange.of(partial)` builds a change
with every list present. `ScheduleChange.isEmpty(change)` is true when all six lists are empty.
An empty change is not saved.

### 1.5 `AttemptRecord` (attempts created by the domain)

The read shape `RunAttempt` from 002 (`domain/schedules/run-attempt.ts`) is unchanged, so 002's
query fixtures stay valid. Execution writes an `AttemptRecord`, which adds the stored identity:

```ts
interface AttemptRecord extends RunAttempt {   // RunAttempt = the 002 read fields
  readonly id: string;             // stored primary key, needed to update the row
  readonly runId: string;
}
AttemptRecord.start({ id, runId, attemptNo, dueAt, startedAt, correlationId }): AttemptRecord
  // lagMs = startedAt − dueAt (may be negative under clock skew; recorded as is)
AttemptRecord.finish(attempt, { at, outcome, error? }): AttemptRecord
  // finishedAt = max(at, startedAt) (invariant I8); finishing twice throws InvalidStateTransitionError
```

`dueAt` for attempt 1 is `run.scheduledAt`. For attempt n > 1 it is `run.nextAttemptAt` at
claim time (the latest planned retry time, after any postponement).

**Naming**: an attempt's `dueAt` is what Constitution VI calls `scheduledAt`. 002's column name
`due_at` is kept, so no migration or API change is needed.

### 1.6 Execution value objects (`domain/execution/`)

| Name | Kind | Notes |
|---|---|---|
| `ExecutionPolicy` | VO (interface) | §1.3; built by the worker from configuration |
| `backoffDelayMs(n, {baseMs, maxMs}, r)` | pure function | `d = min(maxMs, baseMs·2^(n−1))`; returns `round(d/2 + r·d/2)` (R6) |
| `TaskError` | error class (extends `Error`, not `DomainError`) | `{ code, message, retryable }`, thrown by executors |
| `RUN_ERROR_CODES` | const | `TASK_TIMEOUT`, `RUN_STALLED`, `EXECUTOR_ERROR` (all retryable) |
| `RunError` (002) | interface | stored as `task_runs.last_error` JSON: `{ code, message, retryable }` |

`TaskError` is not a `DomainError`: it never reaches HTTP, and it is recorded, not thrown to
callers.

---

## 2. Application (`packages/application`)

### 2.1 Ports

| Port | File | Shape | Adapters |
|---|---|---|---|
| `SchedulerPort` (002, unchanged) | `ports/scheduler.ts` | `scheduleRun`, `unscheduleRun` | `BullMqScheduler`, `DbPollingScheduler`, `RecordingScheduler` (tests) |
| `SchedulerEngine` (new) | `ports/scheduler.ts` | `extends SchedulerPort`; `name`, `start(handler)`, `stop({drainMs})`, `check(signal)` | `BullMqScheduler`, `DbPollingScheduler` |
| `DeliveryHandler` (new) | `ports/scheduler.ts` | `(d: ScheduledDelivery) => Promise<void>`; resolve = handled, reject = redeliver (R2) | `ExecuteRun.execute` |
| `ScheduleRepository` (002, changed) | `ports/schedule-repository.ts` | + `findByRunId(runId)`; `findById` and `findByIdempotencyKey` load live runs; `save` also writes `newAttempts`/`finishedAttempts`, and run updates are conditional on the run's loaded version | Prisma, in-memory |
| `ExecutionQueries` (new) | `ports/execution-queries.ts` | see §2.2 | `PrismaExecutionQueries`, `InMemoryExecutionQueries` |
| `TaskExecutor`, `TaskExecutorRegistry` (new) | `ports/task-executor.ts` | [contracts/task-executor.md](./contracts/task-executor.md) | `StubTaskExecutor`, `MapTaskExecutorRegistry`; `ScriptedExecutor` (tests) |
| `Random` (new) | `ports/random.ts` | `next(): number` in `[0, 1)` | `MathRandom` (infra), `SeededRandom` (tests) |

DI tokens: `SCHEDULER_ENGINE`, `EXECUTION_QUERIES`, `TASK_EXECUTORS`, `RANDOM`.

### 2.2 `ExecutionQueries`

```ts
interface HandOffCandidate {
  readonly scheduleId: string; readonly runId: string;
  readonly attempt: number;        // attemptCount + 1
  readonly dueAt: Date;            // nextAttemptAt
  readonly originCorrelationId: string;
}
interface StalledCandidate { readonly scheduleId: string; readonly attempt: AttemptRecord }  // the running attempt row

interface ExecutionQueries {
  /** pending/retrying runs of active schedules with nextAttemptAt ≤ until, ordered by run id, after `afterRunId`. */
  findDueForHandOff(until: Date, afterRunId: string | null, limit: number): Promise<HandOffCandidate[]>;
  /** running runs whose current attempt started before now − (schedule timeout + graceMs). */
  findStalled(now: Date, graceMs: number, limit: number): Promise<StalledCandidate[]>;
  /** ids of active cron schedules with no pending run. */
  findActiveCronWithoutPending(limit: number): Promise<string[]>;
}
```

### 2.3 Use cases (`use-cases/execution/`)

| Use case | Called by | Input → output | Deps |
|---|---|---|---|
| `ExecuteRun` | the engine (delivery handler) | `ScheduledDelivery` → `void` | repository, scheduler (producer), executors, cron, clock, ids, random, logger, correlation; options `{ policy, engine }` |
| `RecoverStalledRuns` | worker periodic job | `()` → `{ recovered: number }` | queries, repository, scheduler, clock, random, logger; options `{ policy, stallGraceMs, engine }` |
| `ResyncScheduler` | worker startup + periodic job | `()` → `{ handedOff, repaired }` | queries, repository, scheduler, cron, clock, ids, logger; options `{ lookaheadMs, engine }` |

Shared helpers: 002's `handOff()` and `withdraw()` are moved from `use-cases/schedules/` to
`use-cases/shared/handoff.ts` and reused. A new `saveWithRetry(load, decide, rounds = 3)`
helper implements the R3 re-decision loop.

### 2.4 Test doubles and contract suites (`application/src/testing/`)

| Item | Purpose |
|---|---|
| `ScriptedExecutor` | Scripted outcomes per call (R14); records calls with their signals |
| `SeededRandom` | mulberry32, deterministic |
| `InMemoryExecutionQueries` | over `InMemoryScheduleStore` |
| `InMemoryScheduleRepository` (changed) | live runs, attempts, `findByRunId`, version-guarded run writes, `beforeSave` hook for race tests |
| `describeSchedulerEngineContract(t, label, harness)` | E1–E13 ([contracts/scheduler-engine.md](./contracts/scheduler-engine.md)); imports nothing from vitest |
| `describeExecutionQueriesContract` | in-memory vs Prisma |
| `describeRandomContract` | `SeededRandom` vs `MathRandom`: values in `[0, 1)`, never throws |
| `describeTaskExecutorContract` | X1, X2, X4, X5 ([contracts/task-executor.md](./contracts/task-executor.md#suite)); `StubTaskExecutor` and `ScriptedExecutor` now, real executors in 004 |
| `describeScheduleRepositoryContract` (changed) | + live runs, attempts, version guard on run writes |
| `execution-builders.ts` | Helpers to seed `running`/`retrying` runs and attempts |

---

## 3. Persistence (`packages/infrastructure`, migration `0002_execution`)

### 3.1 New table `scheduler_jobs` (DB-polling engine only)

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK, from `IdGenerator` |
| `run_id` | `text` | no | Not a foreign key: engine bookkeeping is independent (R12) |
| `attempt_no` | `integer` | no | `CHECK (attempt_no >= 1)` |
| `due_at` | `timestamptz(3)` | no | |
| `correlation_id` | `text` | no | |
| `locked_by` | `text` | yes | Consumer instance id |
| `locked_until` | `timestamptz(3)` | yes | Lease end; `CHECK ((locked_by IS NULL) = (locked_until IS NULL))` |
| `created_at`, `updated_at` | `timestamptz(3)` | no | Written by the application clock |

Indexes: `UNIQUE (run_id, attempt_no)`; `(due_at)`.

Prisma model `SchedulerJob` (`@@map("scheduler_jobs")`). The claim query is raw SQL
(`$queryRaw`) because it needs `FOR UPDATE SKIP LOCKED`.

### 3.2 New indexes on `task_runs` (hand-added SQL)

```sql
CREATE UNIQUE INDEX task_runs_one_running_per_schedule ON task_runs (schedule_id) WHERE status = 'running';
CREATE UNIQUE INDEX task_runs_one_pending_per_schedule ON task_runs (schedule_id) WHERE status = 'pending';
```

The stalled-run query uses the existing `task_runs_status_next_attempt_at_idx` (leading
`status`) and `run_attempts_run_id_attempt_no_key`. The hand-off query uses
`task_runs_status_next_attempt_at_idx`.

### 3.3 Repository write order (per `save` transaction)

1. Update the schedule: `WHERE id AND version = expected`. If nothing matches →
   `ConcurrentModificationError`, and nothing is written.
2. Update the changed runs: `WHERE id AND version = run.loadedVersion` (the version `TaskRun`
   recorded when it was planned or rehydrated). A miss is recorded in
   `skippedRunIds`.
3. Insert the new runs.
4. Insert the new attempts, then update the finished attempts (`WHERE id`).

Runs are updated before inserts, so the partial unique indexes (§3.2) are never violated in
the middle of a transaction.

### 3.4 Mappers

- `task-run.mapper.ts`: `lastError` JSON ↔ `RunError`; `result` JSON ↔ `JsonValue`. The
  shapes are unchanged from 002.
- New `run-attempt.mapper.ts`: both directions. 002 read attempts inline in the queries
  adapter; that code now uses this mapper too.

---

## 4. Invariants (checked by tests)

| # | Invariant | Enforced by |
|---|---|---|
| I1 | At most one `running` run per schedule | `beginAttempt` rules 5 and 6; schedule version guard; partial unique index |
| I2 | At most one `pending` run per schedule | Materialisation no-op rule; version guard; partial unique index |
| I3 | `attemptCount` = the number of attempt rows of the run | Claim writes the run and the attempt in one transaction |
| I4 | A `running` run has exactly one attempt with outcome `running`: its last one | `start` and `finish` in the same transaction as the attempt |
| I5 | `nextAttemptAt` is non-null if and only if the run is `pending` or `retrying` | `TaskRun` methods |
| I6 | A `completed` schedule is one-off and has no live run | `finishAttempt` |
| I7 | An active cron schedule has a `pending` run, except during one transaction | Claim/skip materialise; resync repairs (FR-024, FR-028) |
| I8 | Every terminal attempt has `finishedAt ≥ startedAt` | `AttemptRecord.finish` |
