# Research: Scheduler Engine (003)

Phase 0 decisions for [plan.md](./plan.md). Each entry gives the decision, the reason and the
alternatives rejected. Requirement ids (FR-, SC-) refer to [spec.md](./spec.md). "002 FR-x"
refers to `specs/002-schedule-api/spec.md`.

The decisions of 001 (R1–R18) and 002 (R1–R16) still apply unless an entry here changes one,
and says so.

---

## R1. Layer placement

**Decision**: each concern lives in exactly one layer.

| Concern | Layer | Why there |
|---|---|---|
| Run state machine (`start`, `succeed`, `scheduleRetry`, `fail`, `postpone`), attempt lifecycle, schedule execution decisions (`beginAttempt`, `finishAttempt`, `recoverStalled`, `ensureNextOccurrence`), backoff formula, misfire/overlap rules, `paused → completed` | `packages/domain` | Pure rules. Time, ids, randomness and the next cron time are passed in |
| `ExecuteRun`, `RecoverStalledRuns`, `ResyncScheduler`; ports `SchedulerEngine`, `ExecutionQueries`, `TaskExecutor`/`TaskExecutorRegistry`, `Random`; `StubTaskExecutor`; test doubles and contract suites | `packages/application` | Orchestration through ports only |
| `BullMqScheduler`, `DbPollingScheduler`, `PrismaExecutionQueries`, repository changes, `MathRandom`, migration `0002_execution`, config variables | `packages/infrastructure` | Libraries and drivers (BullMQ, Prisma, SQL) |
| Engine selection, periodic jobs, startup resync, shutdown order | `apps/worker` (and `apps/api` for the producer) | Composition roots |
| — | `packages/contracts` | Unchanged: no HTTP change (FR-042) |

`apps/web` does not change.

---

## R2. Port shape: producer stays, consumer is a separate interface (FR-001–FR-007)

**Decision**: keep 002's `SchedulerPort` (`scheduleRun`, `unscheduleRun`) unchanged, and add
`SchedulerEngine extends SchedulerPort` with the consumer half and health:

```ts
type DeliveryHandler = (delivery: ScheduledDelivery) => Promise<void>;
interface SchedulerEngine extends SchedulerPort {
  readonly name: EngineName;                        // "bullmq" | "db"
  start(handler: DeliveryHandler): Promise<void>;   // begin intake, at most `concurrency` in flight
  stop(options: { drainMs: number }): Promise<void>;// stop intake, await in-flight up to drainMs
  check(signal: AbortSignal): Promise<void>;        // health (HealthIndicator shape)
}
```

- The api depends only on `SchedulerPort`. It gets a real engine object whose consumer half it
  never calls. The worker depends on `SchedulerEngine`.
- **Handler semantics**: the handler resolving means "handled", whatever the outcome (executed,
  skipped, failed, retried). The engine then forgets the delivery. The handler rejecting means
  "not handled" (only for infrastructure failures, such as the database being down). The engine
  MUST deliver it again after a fixed redelivery delay of 5 s (`ENGINE_REDELIVERY_DELAY_MS`, a
  constant in each adapter). This makes the spec edge case "database unreachable during a
  delivery" work identically on both engines.
- `check` lets an engine act as the readiness "engine" indicator. This replaces 001's
  "Redis or database" stand-in (FR-035).

**Rationale**: the api never consumes. A separate interface keeps the producer contract and
`RecordingScheduler` from 002 untouched, and stops the api from calling `start` by accident.

**Alternatives rejected**:
- One interface with all five methods (as in `docs/architecture.md` §6): every test double
  would need dummy consumer methods.
- `health(): {ok, detail}`: the `HealthIndicator` shape from 001 already exists and is what
  `CheckReadiness` consumes.
- BullMQ job retries for redelivery: Constitution IV forbids engine-native retry features.
  Rescheduling the job by hand keeps both engines on the same rule.

---

## R3. Consistency model for execution writes (FR-008, FR-009, FR-011, FR-017, FR-026)

**Decision**: execution goes through the 002 aggregate. The `Schedule` aggregate now holds its
**live runs**: `pending`, `retrying` **and** `running`. Every execution decision is load →
decide on the aggregate → `ScheduleRepository.save(schedule, change, expectedVersion)`, the
same flow as 002's lifecycle commands.

- Every execution write bumps the schedule `version`. Claims, finishes, skips, recoveries and
  materialisations are therefore serialised with each other and with pause/resume/cancel. The
  schedule's `updatedAt` changes only when its status changes, so "last update" in the API
  still means a definition or status change.
- On `ConcurrentModificationError`, the use case reloads and decides again, for up to 3 rounds.
  If it still loses, it throws, the handler rejects, and the engine redelivers (R2).
- **The overlap check is atomic with the claim** (FR-011): the aggregate sees every running
  run, and two concurrent claims cannot both commit on the same version.
- **Run writes are conditional on the run's loaded `version`.** This replaces 002's "only while
  `pending`/`retrying`" filter, which would block finishing a `running` run. `skippedRunIds`
  keeps its meaning: changed runs that were no longer as loaded.
- **Defence in depth, in the database** (Constitution III): migration `0002_execution` adds two
  partial unique indexes:
  - at most one `running` run per schedule (FR-009);
  - at most one `pending` run per schedule (FR-024).
  The repository writes run updates before inserts in each transaction, so the
  cancel-then-create and claim-then-materialise sequences never trip them.
- `ScheduleRepository.findByRunId(runId)` is added: it loads the aggregate that owns a run.
- 002's lifecycle retry budget (`ROUNDS`) goes from 2 to 3, because execution writes now also
  bump the version.

**Rationale**: one guard (the schedule version) covers every race the spec lists: duplicate
delivery, two workers, a claim against cancel, finish against pause, and stall recovery
against a late finisher. The in-memory repository gets the same semantics for free, so use-case
tests prove them without a database.

**Alternatives rejected**:
- Row locks (`SELECT … FOR UPDATE`) inside a callback-style unit of work: this needs a
  transaction-scoped port (the `UnitOfWork` 002 deferred), and in-memory fakes cannot show lock
  behaviour.
- A version bump only when the set of open runs changes: it is correct, but every rule would
  need its own reasoning. "Always bump" is one rule.
- Run-level CAS only, without the schedule version: it cannot make the overlap check atomic
  across two different runs.

---

## R4. `ExecuteRun`: the delivery handler (FR-008–FR-017, FR-033)

**Decision**: one use case, `ExecuteRun.execute(delivery)`, in
`application/use-cases/execution/`. All of it runs inside
`CorrelationContext.run(attemptCorrelationId)`, where `attemptCorrelationId = ids.next()`.

1. **Load** `repository.findByRunId(delivery.runId)`. Unknown → `run.delivery_skipped`
   (`reason: run_not_found`, warn), resolve.
2. **Decide the start**: `schedule.beginAttempt({ runId, attempt, deliveryDueAt, now, policy,
   next, attemptCorrelationId })`, where `next` is `{ at, runId }` pre-computed for a recurring
   schedule (R7). It returns exactly one of:
   - `skip(reason)`: the schedule is not `active`, the run is not open, the attempt is
     outdated, or the delivery is **stale** (its `dueAt` is earlier than the run's current
     `nextAttemptAt`, after a replace or postpone). Nothing is written.
   - `postponed(at)`: a retry while another run is running (FR-009, clarification 1).
   - `cancelled(reason)`: `OVERLAP_SKIPPED` or `MISFIRE_SKIPPED`, plus the next occurrence.
   - `claimed(attempt)`: the run is `running`, the attempt record is `running`, and the next
     occurrence exists for a recurring first attempt (FR-013).
3. **Save** (R3). After commit, hand off `change.toHandOff`: the next occurrence, or the
   postponed retry. Uses 002's `handOff()`, now also used by the worker.
4. **Execute** if claimed: R5.
5. **Finish**: reload, then `schedule.finishAttempt({ runId, attemptNo, outcome, now, policy,
   random })`, then save, then hand off a planned retry. If the run is no longer `running`
   with that attempt number, the change is empty and `run.late_result_discarded` is logged
   (FR-017).
6. Resolve. Only infrastructure errors propagate (R2).

Order of the checks in `beginAttempt`: eligibility → stale → overlap → misfire → claim.
Overlap comes before misfire, so a late occurrence that also overlaps is recorded as
`OVERLAP_SKIPPED`, the more specific reason.

**Rationale**: the domain makes every decision with time and ids passed in. The use case only
loads, saves, hands off and runs the executor. Everything is testable with `FakeClock`,
`SeededRandom`, `ScriptedExecutor` and the in-memory store.

---

## R5. Timeout and stop signal (FR-014, SC-005)

**Decision**: the use case creates an `AbortController` and races:

- `executor.execute(payload, { signal, runId, attempt, type })`;
- `clock.delay(timeoutMs, timerSignal)`.

If the timer wins, it aborts the executor's signal with a `TaskTimeoutError` reason, and
records outcome `timeout` with error `TASK_TIMEOUT` (retryable). The use case does not wait for
the executor any longer. A late settlement is ignored, because its promise is no longer
awaited. The timer is cancelled when the executor settles first.

- Unclassified throws (anything that is not a `TaskError`) → `EXECUTOR_ERROR`, retryable
  (FR-016). The message is clipped to 500 characters and the stack is logged, not stored.
- An executor that ignores the signal keeps running in the background after the timeout. The
  worker slot is released anyway, because the handler resolves. This is accepted for the stub.
  Feature 004's executors must honour the signal (contracts/task-executor.md).

**Rationale**: `Clock.delay` already supports abort (001). `FakeClock` makes timeout tests
instant and exact.

**Alternatives rejected**: `AbortSignal.timeout()` reads the real clock and cannot be tested
with `FakeClock`.

---

## R6. Retry, backoff, postponement and the paused/cancelled cases (FR-018–FR-021)

**Decision**:

- `backoffDelayMs(failedAttemptNo, { baseMs, maxMs }, r)`, with `r ∈ [0, 1)` from the new
  `Random` port, returns `d/2 + r × d/2`, where `d = min(maxMs, baseMs × 2^(n−1))`. It lives in
  `domain/execution/retry-policy.ts`. The result is rounded to whole milliseconds.
- `finishAttempt` on a failure (`failed`, `timeout` or `stalled`):
  - not retryable, or `attemptCount ≥ maxAttempts` → run `failed`, and a one-off schedule →
    `completed` (from `active` or `paused`, clarification 3);
  - retryable and attempts left, schedule `active` → run `retrying` with
    `nextAttemptAt = now + delay` and `lastError`, handed off as attempt n+1;
  - retryable and attempts left, schedule `paused` → run `retrying`, **not** handed off. It is
    held for resume (002 FR-032);
  - retryable and attempts left, schedule `cancelled` → run `retrying`, then `cancelled`
    (`USER_CANCELLED`) in the same change (clarification 4).
- **Postpone** (overlap on a retry, clarification 1): `run.postpone(now + delay(attemptCount),
  now)`. It keeps status `retrying` and `attemptCount`, and moves `nextAttemptAt`. The same
  attempt number is handed off again. The engine's replace semantics (P1) move the delivery.
- `Random` port: `next(): number` in `[0, 1)`. `MathRandom` in production, `SeededRandom`
  (mulberry32) in tests (Constitution V: randomness seeded).

**Rationale**: "equal jitter" keeps a guaranteed minimum wait (d/2) and still spreads retries.
It gives the testable 1–2 s, 2–4 s and 4–8 s windows of US2 scenario 4.

---

## R7. Next-occurrence materialisation (FR-013, FR-022–FR-024, FR-028)

**Decision**:

- The use case computes `next = cron.nextAfter(expr, tz, max(run.scheduledAt, now))`, plus a
  fresh run id, **before** deciding. It passes them to the domain, the same way 002's resume
  receives `next`. The domain uses them only where FR-023 allows: a recurring first-attempt
  claim, an overlap or misfire skip, or a repair.
- If a run already exists at `next.at`, the domain does not create one (FR-022 no-op). The
  aggregate checks its live runs. A clash with a *terminal* run at the same time is impossible:
  `next.at` is strictly after both the current run's time and `now`, and terminal runs lie in
  the past. The `UNIQUE(schedule_id, scheduled_at)` index remains the last guard. A violation
  there surfaces as a failed save and leads to redelivery, never to a duplicate.
- `ensureNextOccurrence(now, next)` (resync repair, FR-028): for an `active` cron schedule with
  no `pending` run, it creates one at `next.at`, where `next` is computed from `now`.
- DST handling is the `CronCalculator` from 002 (research R4 there). Nothing new.

**Alternatives rejected**: materialising at finish time (the "classic" approach) would delay
the next occurrence behind a long run. The spec chose claim time.

---

## R8. Misfire (FR-010, clarification 2)

**Decision**: misfire is checked only in `beginAttempt`, for attempt 1:
`now − run.scheduledAt > misfireThresholdMs`.

- `fire_once` → continue to the claim;
- `skip` and recurring → `cancelled(MISFIRE_SKIPPED)` plus the next occurrence;
- one-off → always continue.

`MISFIRE_POLICY` and `MISFIRE_THRESHOLD_MS` are worker settings, passed to the use case as an
`ExecutionPolicy` value. Resync never judges lateness. It only hands off.

**Note**: a one-off resumed late (002 `dueNow`) keeps `scheduledAt`, so its attempt 1 `dueAt`
and `lagMs` honestly show the full delay. Misfire does not apply to it (one-off).

---

## R9. Stalled-run recovery (FR-025, FR-026, SC-006)

**Decision**: `RecoverStalledRuns.execute()` runs every `RESYNC_INTERVAL_MS`:

1. `ExecutionQueries.findStalled(now, stallGraceMs, limit 100)` selects runs in `running` whose
   current attempt (`attempt_no = attempt_count`) has
   `started_at + schedules.timeout_ms + grace < now`.
2. For each one: load the aggregate, then `schedule.recoverStalled({ runId, attemptNo, now,
   policy, random })`. This is `finishAttempt` with outcome `stalled` and error `RUN_STALLED`
   (retryable). Save with the version guard, then hand off a planned retry.
3. A version conflict means someone else got there first (another worker, or the late
   finisher). Reload and decide again. If the run is no longer stalled, the decision is a
   no-op (FR-026).

**Rationale**: the threshold uses the stored per-schedule timeout. Any attempt still executing
past `timeout + grace` must have lost its worker, because the use case always records a
timeout at `timeoutMs` (R5).

---

## R10. Resync (FR-027–FR-029, SC-003)

**Decision**: `ResyncScheduler.execute()` runs at worker startup (in the background, after the
engine starts consuming) and then every `RESYNC_INTERVAL_MS`:

1. **Hand-offs**: page through `ExecutionQueries.findDueForHandOff(horizon, cursor, 500)`,
   ordered by run id. It returns `pending` and `retrying` runs of `active` schedules whose
   `next_attempt_at ≤ now + 2 × RESYNC_INTERVAL_MS`. Each one is handed off as
   `{ runId, attempt: attemptCount + 1, dueAt: nextAttemptAt, correlationId: schedule's origin
   correlation id }`. Re-handing off an existing delivery is a no-op (P1), so nothing is
   delivered twice (FR-027).
2. **Repair**: `ExecutionQueries.findActiveCronWithoutPending(500)` → load the aggregate,
   `ensureNextOccurrence`, save, hand off (FR-028).
3. Log `resync.completed` with `handedOff`, `repaired` and `durationMs` (FR-029).

- **Lookahead horizon instead of a full scan**: a run due far in the future whose hand-off was
  lost is picked up when it comes within the horizon. That is still at least one interval
  before it is due, so it runs on time. This bounds each pass to the runs that matter now,
  instead of every open run in the system.
- It never blocks delivery: the engine is already consuming, and resync is just another
  producer.
- With several workers, each resyncs. That is harmless, because hand-offs are idempotent and
  repairs are version-guarded.

**Alternatives rejected**: a full scan on every pass is O(open runs) every minute. Resync only
at startup misses api hand-off failures while the worker runs (002 FR-006 relies on resync).

---

## R11. BullMQ engine (FR-001–FR-007, FR-040)

**Decision**: `BullMqScheduler` in `infrastructure/src/scheduling/bullmq/`, on **bullmq 6.x**
(latest 6.7.12; ioredis ≥ 5 is an optional peer, so the repo's ioredis 6 works).

- **Queue** `task-runs`. Job id `${runId}-a${attempt}` (no `:`). Data `{ runId, attempt,
  dueAt (ISO), correlationId }`. Options: `delay = max(0, dueAt − clock.now())`,
  `attempts: 1`, `removeOnComplete: true`, `removeOnFail: true`. No job schedulers or repeat
  jobs (Constitution IV).
- **`scheduleRun`** (upsert, P1): `getJob(id)`:
  - none → `add`;
  - `delayed`/`waiting` with the same `data.dueAt` → no-op;
  - `delayed`/`waiting` with a different `dueAt` → `remove`, then `add`;
  - `active` → leave it alone (in flight).
  A concurrent `add` with the same id is ignored by BullMQ, which gives the idempotency.
- **`unscheduleRun`** (P2): remove `${runId}-a1` … `${runId}-a10` (attempts are ≤ 10, from 002's
  `MAX_ATTEMPTS_RANGE`). A failure to remove an active (locked) job is ignored (P3).
- **Consumer**: `new Worker('task-runs', processor, { autorun: false, concurrency:
  WORKER_CONCURRENCY })`, then `run()`. The processor calls the handler. If the handler
  rejects: `job.moveToDelayed(now + 5000, token)` and throw `DelayedError` (R2). Stalled jobs
  are re-delivered by BullMQ's own lock and stall checker. The domain guard absorbs
  duplicates.
- **`stop({ drainMs })`**: `worker.close()` raced against `drainMs`. On timeout,
  `worker.close(true)`. The cut-off runs stay `running` (FR-030).
- **`check`**: Redis `PING` on the producer connection.
- **Connections**: the adapter builds its own ioredis clients from `REDIS_URL`. The `Worker`
  needs `maxRetriesPerRequest: null` (blocking commands). The `Queue` uses
  `enableOfflineQueue: false`, so a hand-off fails fast when Redis is down (002 FR-006 path).
  The 001 readiness client stays as it is for the api's own use.
- **Verification spike** (first BullMQ task): confirm on 6.7.x that `getJob`/`getState`,
  `remove`, `moveToDelayed` with `DelayedError`, and `close(force)` behave as above. If an API
  differs, adjust this entry before coding.

---

## R12. Database-polling engine (FR-001–FR-007, FR-040)

**Decision**: `DbPollingScheduler` in `infrastructure/src/scheduling/db-polling/`, over a new
table `scheduler_jobs` (data-model §3). The engine owns this table, and it holds only
rebuildable state (FR-004).

- **`scheduleRun`**: `INSERT … ON CONFLICT (run_id, attempt_no) DO UPDATE SET due_at,
  correlation_id WHERE scheduler_jobs.locked_until IS NULL OR scheduler_jobs.locked_until <
  $now`. A leased (in-flight) row is left alone.
- **`unscheduleRun`**: `DELETE … WHERE run_id = $1 AND (locked_until IS NULL OR locked_until <
  $now)`.
- **Consumer loop**: every `DB_POLL_INTERVAL_MS`, while free slots > 0:
  - claim with `UPDATE … FROM (SELECT id … WHERE due_at ≤ $now AND (locked_until IS NULL OR
    locked_until < $now) ORDER BY due_at LIMIT $free FOR UPDATE SKIP LOCKED) … SET locked_by =
    $consumerId, locked_until = $now + lease RETURNING *`;
  - dispatch each row to the handler;
  - on resolve → `DELETE WHERE id AND locked_by = $consumerId`;
  - on reject → unlock with `due_at = $now + 5 s` (R2).
  When a batch fills every free slot, the loop polls again immediately instead of sleeping.
- **Time**: `$now` comes from the injected `Clock`, not `now()` in SQL. All stored times are
  written by the application, as in 002, and hosts' clocks are assumed synchronised.
- **Lease** (`DB_LEASE_MS`, default 60 s), with no renewal. If a lease expires during a long
  attempt, the row is re-delivered. The domain guard finds the run `running` and the delivery
  becomes a no-op, which deletes the row. If a consumer crashes before claiming, the run is
  re-delivered after the lease (contract E6).
- **`stop`**: stop the loop, then await in-flight handlers up to `drainMs`. Rows of abandoned
  deliveries keep their lease and expire normally.
- **`check`**: `SELECT 1`.

**Alternatives rejected**:
- `LISTEN/NOTIFY` for wake-ups: an extra moving part. The 1 s polling bound already meets
  SC-001.
- A foreign key from `scheduler_jobs.run_id` to `task_runs`: the engine must not depend on
  application tables, and the contract suite uses arbitrary run ids.

---

## R13. Graceful shutdown (FR-030, SC-010)

**Decision**: the worker's `close()` runs, in order:

1. `engine.stop({ drainMs: SHUTDOWN_GRACE_MS })`;
2. stop the periodic jobs (await the current pass);
3. stop the heartbeat;
4. `app.close()` (Prisma and Redis disconnect).

- `createGracefulShutdown` (001) gets `graceMs = SHUTDOWN_GRACE_MS + 5000` for the worker, so
  the drain limit, not the forced exit, decides. A drain that hits its limit still ends with
  exit 0 (FR-030). Only a hang in steps 2–4 forces exit 1.
- The worker's `SHUTDOWN_GRACE_MS` default becomes **30 000** (the api keeps 10 000). The base
  schema entry is overridden in the worker schema. Compose sets the worker's
  `stop_grace_period` to 40 s.

**Rationale**: this reuses the 001 variable and mechanism. One variable means "how long
in-flight work may take on shutdown" for both services.

---

## R14. Executors (FR-031, FR-032)

**Decision**:

- Port `TaskExecutor { type; execute(payload, ctx: { signal, runId, attempt }):
  Promise<JsonValue> }` and `TaskExecutorRegistry { get(type): TaskExecutor }`, in
  `application/ports/task-executor.ts`. Failures throw `TaskError { code, message, retryable }`
  (a domain error type, `domain/execution/task-error.ts`).
- `StubTaskExecutor` (`application/src/execution/stub-task-executor.ts`) is production code,
  registered for all four types by the worker. It returns `{ stub: true, type, runId, attempt }`
  at once.
- `ScriptedExecutor` (`application/src/testing/`) takes a per-call script: `succeed(result)`,
  `failRetryable(code)`, `failPermanent(code)`, `hang()` (never settles, honours the signal),
  `hangIgnoringSignal()`, `throwUnclassified()`. It records every call.
- `MapTaskExecutorRegistry` is built in the composition root. Feature 004 swaps the stubs for
  real executors without touching `ExecuteRun`.

---

## R15. Correlation and logging (FR-033, FR-034, SC-011)

**Decision**:

- Every delivery is handled inside `CorrelationContext.run(attemptCorrelationId)`, so the
  logger adds `correlationId` itself (001). Execution records also carry `originCorrelationId`
  (the schedule's), `deliveryCorrelationId` (the delivery's, which is the id of whatever
  handed it off), `scheduleId`, `runId`, `attempt` and `engine`.
- Hand-offs made by the worker (the next occurrence, a retry, a postponement) carry the
  attempt's correlation id. Resync hand-offs carry the schedule's origin id. A run can
  therefore be traced from the request that created it, through each hand-off, to each attempt
  (SC-011).
- Periodic jobs run each pass in a fresh correlation scope.
- Event names: [contracts/logging.md](./contracts/logging.md). Payloads and results are never
  logged.

---

## R16. Configuration (FR-037)

**Decision**: [contracts/configuration.md](./contracts/configuration.md) lists every new
variable.

- The **worker** gets: `WORKER_CONCURRENCY`, `RETRY_BASE_DELAY_MS`, `RETRY_MAX_DELAY_MS`,
  `STALL_GRACE_MS`, `RESYNC_INTERVAL_MS`, `MISFIRE_POLICY`, `MISFIRE_THRESHOLD_MS`,
  `DB_POLL_INTERVAL_MS`, `DB_LEASE_MS`, and the `SHUTDOWN_GRACE_MS` default of 30 000.
- The **api** gets nothing new. It already has `SCHEDULER_ENGINE` and `REDIS_URL`.
- `REDIS_URL` is already required at startup when `SCHEDULER_ENGINE=bullmq`, by 001's
  cross-field rule in `loadConfig`. Nothing changes here.
- Lower bounds are low enough for fast e2e tests: retry base ≥ 100 ms, poll ≥ 100 ms, resync
  ≥ 1 s.
- No cross-field rule for base > max: the formula's `min()` keeps the delay bounded by `max`.

---

## R17. Readiness (FR-035)

**Decision**: in both the api and the worker, the readiness indicator named `engine` becomes
the active `SchedulerEngine` itself (its `check`). For `bullmq` that is a Redis `PING` on the
engine's own connection. For `db` it is `SELECT 1`. `/ready` behaviour and shape are unchanged.
The 001 `RedisHealthIndicator` is then no longer wired. It stays exported, together with its
integration test.

---

## R18. Tests for this feature (Constitution V, FR-039–FR-041)

| Level | What | Where |
|---|---|---|
| Domain unit | Run state machine (every allowed and refused transition); `beginAttempt` decision table (eligibility × stale × overlap × misfire × kind); `finishAttempt` matrix (outcome × retryable × attempts left × schedule status); `recoverStalled`; `ensureNextOccurrence`; backoff bounds over seeded values; `paused → completed` | `packages/domain/src/**/execution*.unit.test.ts` |
| Use-case unit | `ExecuteRun` (US1–US3 scenarios), `RecoverStalledRuns`, `ResyncScheduler`, with `FakeClock`, `SeededRandom`, `ScriptedExecutor`, `RecordingScheduler`, the in-memory store, `StubCronCalculator`. Concurrency races are simulated with the repository's `beforeSave` hook | `packages/application/src/use-cases/execution/*.unit.test.ts` |
| Contract | `describeSchedulerEngineContract` (E1–E13) plus 002's producer contract, against both engines. `ExecutionQueries` contract against in-memory and Prisma. 002's repository contract is extended with live runs, attempts and version-guarded run writes | `application/src/testing/*.contract.ts`, run from `infrastructure/**/*.int.test.ts` (containers) and `*.contract.test.ts` (in-memory) |
| Integration | Migration `0002` (tables, partial unique indexes); the BullMQ and DB engines on Testcontainers Redis and Postgres; SC-001 timing sample (200 deliveries per engine) | `packages/infrastructure/src/**/*.int.test.ts` |
| e2e (worker) | For **each** engine: create → run → success (stub); retry → failed (scripted); two workers, no duplicates (SC-002); restart and engine switch with resync (SC-003); graceful shutdown (SC-010) | `apps/worker/test/*.e2e.test.ts` |
| e2e (api) | Readiness reports the engine down (FR-035); FR-043 "next run time" with two open runs | `apps/api/test/*.e2e.test.ts` |

Engine contract scenarios E1–E13 are defined in
[contracts/scheduler-engine.md](./contracts/scheduler-engine.md). They cover spec FR-040 items
1–9, plus redelivery after a rejected handler (E8), past-due delivery (E3), the concurrency cap (E12) and recovery after an outage (E13).

---

## R19. Database schema: migration `0002_execution`

**Decision**: one new, append-only migration (`0001` is applied and never edited):

- table `scheduler_jobs` (DB engine bookkeeping, R12) with `UNIQUE(run_id, attempt_no)` and an
  index on `due_at`;
- partial unique index `task_runs_one_running_per_schedule` on `(schedule_id) WHERE status =
  'running'`;
- partial unique index `task_runs_one_pending_per_schedule` on `(schedule_id) WHERE status =
  'pending'`;
- no change to `run_attempts`. 002 created it with every field this feature writes.

The Prisma schema gets a `SchedulerJob` model. The partial indexes are hand-added SQL, because
Prisma cannot model them, the same way 002 hand-added its CHECK constraints.

---

## R20. Reference-doc deviations (CLAUDE.md: say why)

| Reference (`docs/`) | This feature | Why |
|---|---|---|
| §3: only `active → completed` | Adds `paused → completed` for one-off schedules | Spec clarification 3 |
| §6: one `SchedulerPort` with five methods | `SchedulerPort` (producer) + `SchedulerEngine` (consumer, `check`) | R2: the api never consumes |
| §6: `health(): {ok, detail}` | `check(signal)` (the `HealthIndicator` shape) | Reuses 001 readiness |
| §6 BullMQ: "remove and re-add, or change its delay" | Remove and re-add for any due-time change; active jobs left alone | R11: one path for delayed and waiting jobs |
| §6 DB: `now()` in SQL | The application clock passed as a parameter | R12: times are written by the application (002 rule) |
| §7 Execute step 3: overlap only for new fires | A retry that overlaps is postponed | Spec clarification 1 |
| §7 Recovery: misfire applied in resync | Misfire checked only at start time | Spec clarification 2 |
| §7 Recovery: re-submit all pending runs | Lookahead horizon of 2 × interval, plus repair of missing occurrences | R10 |
| §7 Failure: a run cancelled mid-retry is not covered | Retryable failure after cancel → `cancelled` (`USER_CANCELLED`) | Spec clarification 4 |
| §8 config: `SHUTDOWN_GRACE_MS` single default | The worker default is 30 s | R13 |

`docs/architecture.md` §3, §4, §6, §7 and §8 are updated alongside this plan's implementation
(a task in `tasks.md`).

---

## New dependencies (Constitution VIII)

| Package | Where | Why | Alternatives |
|---|---|---|---|
| `bullmq` ^6.7 | `packages/infrastructure` | The queue-based engine required by the spec (FR-001) and named in the constitution's stack | — (mandated) |

No new dependency in `domain` or `application`. `Random` is a port, so no library is needed.
