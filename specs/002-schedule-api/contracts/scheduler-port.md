# Contract: `SchedulerPort`, producer half (002)

This contract is declared in `packages/application/src/ports/scheduler.ts`. Feature 002 uses
only the producer half. Feature 003 adds the consumer half (`start`, `stop`, `health`) to the
same interface, and its engine contract suite MUST include every obligation below.

```ts
interface ScheduledDelivery {
  readonly runId: string;
  readonly attempt: number;        // 1 in 002
  readonly dueAt: Date;            // UTC
  readonly correlationId: string;  // correlation id of the request that caused the hand-off
}

interface SchedulerPort {
  scheduleRun(delivery: ScheduledDelivery): Promise<void>;
  unscheduleRun(runId: string): Promise<void>;
}
```

## Obligations

| # | Obligation | Checked by |
|---|---|---|
| P1 | `scheduleRun` is an **upsert per `(runId, attempt)`**. Calling it again with the same pair and the same `dueAt` is a no-op. Calling it with a different `dueAt` **replaces** the earlier hand-off: the run is due only at the new time (spec FR-032). | contract suite (where state is observable), 003 engines |
| P2 | `unscheduleRun` withdraws every pending delivery of the run, for all attempts. For an unknown or already withdrawn run it resolves without error. | contract suite |
| P3 | `unscheduleRun` is best effort. A delivery that is already in flight may still arrive. Consumers (003 `ExecuteRun`) must treat it as a no-op when the run or schedule is no longer eligible (Constitution III). | 003 |
| P4 | After `unscheduleRun(runId)`, a later `scheduleRun` for that run makes it deliverable again (resume after pause). | contract suite |
| P5 | Neither method mutates PostgreSQL state owned by the application. An engine may keep its own bookkeeping (BullMQ jobs, or the DB engine's `scheduler_jobs`), but that state can always be rebuilt from the database (Constitution III). | review, 003 |
| P6 | A rejected promise means "not handed off". Callers log it and rely on 003's resync of `pending` and `retrying` runs. Callers never retry inline. | use-case tests |

## Implementations

| Implementation | Layer | Used by | Notes |
|---|---|---|---|
| `LogOnlyScheduler` | infrastructure | `apps/api` in 002 (both `SCHEDULER_ENGINE` values) | Logs `scheduler.run_scheduled` / `scheduler.run_unscheduled` at debug. Keeps no state, so P1, P2 and P4 hold trivially. Replaced in 003 |
| `RecordingScheduler` | application/testing | unit and e2e tests | Records every call. Exposes `current(): Map<runId, {attempt, dueAt}>`. `failNext(n, error?)` makes the next n calls reject |

The reusable contract suite `schedulerProducer.contract.ts` lives in
`@sta/application/testing`. Like 001's suites, it imports nothing from vitest. It receives a
factory and an optional state probe, and runs P1, P2 and P4 when the probe is available.
