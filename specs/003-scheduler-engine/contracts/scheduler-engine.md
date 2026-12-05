# Contract: `SchedulerEngine` (003)

Declared in `packages/application/src/ports/scheduler.ts`. It extends 002's producer contract
([scheduler-port.md](../../002-schedule-api/contracts/scheduler-port.md), P1–P6), which stays
in force unchanged.

```ts
type EngineName = "bullmq" | "db";
type DeliveryHandler = (delivery: ScheduledDelivery) => Promise<void>;

interface SchedulerEngine extends SchedulerPort {
  readonly name: EngineName;
  /** Begin intake. At most `concurrency` handler calls are in flight per engine instance. */
  start(handler: DeliveryHandler): Promise<void>;
  /** Stop intake at once; await in-flight handlers for up to `drainMs`, then return anyway. */
  stop(options: { readonly drainMs: number }): Promise<void>;
  /** Resolves when the backing store is reachable; rejects otherwise. Settles promptly on abort. */
  check(signal: AbortSignal): Promise<void>;
}
```

## Obligations

| # | Obligation | Spec |
|---|---|---|
| E1 | A handed-off delivery is passed to the handler at or after its `dueAt`, within the engine's tolerance (BullMQ ≤ 500 ms, DB ≤ poll interval + 500 ms, measured by the suite) | FR-002, SC-001 |
| E2 | A delivery is never passed to the handler before its `dueAt` | FR-002 |
| E3 | A `dueAt` in the past is delivered as soon as a slot is free | FR-002 |
| E4 | `scheduleRun` twice for the same `(runId, attempt)` and `dueAt` → one delivery. With a different `dueAt` → one delivery, at the new time only (P1) | FR-003 |
| E5 | `unscheduleRun` before due → no delivery; a later `scheduleRun` makes it deliverable again (P2, P4) | FR-003 |
| E6 | Two engine instances consuming the same store: each delivery reaches exactly one handler under normal operation | FR-007, SC-002 |
| E7 | A consumer that stops responding mid-delivery (crash) → the delivery is passed to a handler again after the lease or stall timeout | FR-007 |
| E8 | A handler that rejects → the same delivery is passed to a handler again after about 5 s; a handler that resolves → never again | R2 |
| E9 | `stop` takes no new delivery after it is called, awaits in-flight handlers up to `drainMs`, and returns within `drainMs` + 1 s even if a handler never settles. Deliveries not yet started survive for the next consumer | FR-030 |
| E10 | Deliveries handed off before a consumer restart are delivered after it starts again | FR-004, SC-003 |
| E11 | `check` resolves while the backing store is up, and rejects (within the readiness timeout) while it is down | FR-035 |
| E12 | At most `concurrency` handler calls are in flight per instance | FR-006 |
| E13 | After the backing store is unreachable and then restored, the same consumer resumes without a restart. A delivery handed off before the outage is delivered after restore, and the engine raises no unhandled error or rejection during the outage | FR-036 |

P3 (best-effort withdrawal) and P6 (a rejected promise means "not handed off") are unchanged.
P5 is restated: an engine's own state (BullMQ keys, `scheduler_jobs` rows) is never read by the
application and can be deleted at any time without losing work, because resync rebuilds it.

## Suite

`describeSchedulerEngineContract(t, label, harness)` lives in `@sta/application/testing` and
imports nothing from vitest. It runs E1–E13 with real time and short intervals, plus 002's
`describeSchedulerProducerContract` with a state probe.

```ts
/** One isolated backing store (own queue prefix, or emptied tables). Its engines share it (E6, E7). */
interface EngineStore {
  make(options: { concurrency: number }): Promise<SchedulerEngine>;
  /** Simulates a crash: drop the consumer without releasing what it holds. */
  crash(engine: SchedulerEngine): Promise<void>;
}

interface SchedulerEngineHarness {
  /** Real time: the suite measures delivery times with it (application code never reads the clock). */
  readonly clock: Clock;
  store(): Promise<EngineStore>;
  /** Make the backing store unreachable, and back again (E11, E13). */
  outage(): Promise<{ restore(): Promise<void> }>;
  readonly toleranceMs: number;
  /** Lease or stall timeout configured for the test instances (E7). */
  readonly redeliveryAfterCrashMs: number;
  /** Optional state probe for 002's producer suite. */
  readonly probe?: (engine: SchedulerEngine) => ReadonlyMap<string, { attempt: number; dueAt: Date }>;
}
```

Each test takes a fresh `store()` and stops every engine it made. Containers are started and
stopped by the test file (`beforeAll`/`afterAll`), not by the harness.

| Run against | Test file | Backing store |
|---|---|---|
| `BullMqScheduler` | `packages/infrastructure/src/scheduling/bullmq/bullmq-scheduler.int.test.ts` | Testcontainers Redis (unique prefix per test); short `lockDuration` and `stalledInterval` |
| `DbPollingScheduler` | `packages/infrastructure/src/scheduling/db-polling/db-polling-scheduler.int.test.ts` | Testcontainers Postgres with migrations; poll 100 ms; lease 2 s |

Both test files MUST pass for the feature to be done (Constitution IV, SC-008).

## Implementations

| Implementation | Layer | Used by |
|---|---|---|
| `BullMqScheduler` | infrastructure | api (producer only) and worker, when `SCHEDULER_ENGINE=bullmq` |
| `DbPollingScheduler` | infrastructure | api (producer only) and worker, when `SCHEDULER_ENGINE=db` |
| `RecordingScheduler` (002) | application/testing | unit tests (producer only) |
| `LogOnlyScheduler` (002) | infrastructure | removed in 003 (T092, approved by the user), with its contract test: no longer wired anywhere |
