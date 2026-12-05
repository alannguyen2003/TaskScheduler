# Feature Specification: Scheduler Engine

**Feature Branch**: `003-scheduler-engine`

**Created**: 2026-12-04

**Status**: Draft

**Input**: User description: "Execute due runs on time through a SchedulerPort with two interchangeable engines (BullMQ and DB polling) selected by SCHEDULER_ENGINE. Cover execution with timeout, retry with backoff, cron next-run materialization, overlap and misfire policies, stalled-run recovery, resync on startup, graceful shutdown, recording actual run times per attempt, and a contract test suite run against both engines. Use a stub executor; real task types are out of scope. Use docs/requirements.md as background; it is reference material, not a spec. List any assumption you take from it explicitly."

## Overview

Feature 002 lets callers create, push and manage schedules. Each schedule gets planned
**runs**, which are handed to the scheduler, but nothing executes them yet. This feature
makes them run.

When a run is due, the system:

- delivers it to a worker at (or shortly after) its planned time;
- makes sure it executes once, even if it is delivered more than once;
- runs the task within a time limit, and records when each **attempt** was due, started
  and finished;
- retries a failed attempt with growing delays, up to the schedule's limit;
- for a recurring schedule, plans the next occurrence;
- applies the overlap rule (a new occurrence while the previous one still runs) and the
  misfire rule (an occurrence that is badly late);
- recovers runs abandoned by a crashed worker, re-submits work after a restart, and stops
  cleanly when asked.

Two delivery mechanisms (**engines**) exist: one built on a job queue (BullMQ) and one
built on polling the database. Exactly one is active, chosen by the `SCHEDULER_ENGINE`
setting. They are interchangeable: every rule above behaves the same with either, and one
shared test suite proves it.

Real task behaviour (reading files, importing, filling forms, sending email) is feature
004. Here, a **stub executor** stands in for every task type.

Who benefits:

- **Operators and integrators** see their tasks actually run on time, with an honest
  record of every attempt, through the existing status views (002).
- **Maintainers** can switch engines, restart or scale workers, and lose or duplicate no
  work.

## Clarifications

### Session 2026-12-04

- Q: When a recurring schedule's older run is waiting to retry and a newer occurrence of the
  same schedule is already running, should the retry still start? → A: No. The retry is
  postponed: it is planned again after its next backoff delay and does not use up an
  attempt. Overlap therefore means "never two running runs of one schedule".
- Q: Should the misfire rule be checked every time a run is about to start, or only when a
  worker re-submits waiting runs? → A: Every time a run's first attempt is about to start,
  whatever made it late (outage, backlog or engine delay). Resync only hands runs off and
  does not apply the misfire rule itself.
- Q: If a one-off schedule is paused while its only run executes, what is the schedule's
  status once that run finishes (success, or failure with no retries left)? → A:
  `completed`. This adds a `paused → completed` transition to the schedule state machine.
- Q: If a schedule is cancelled while one of its runs executes, and that attempt then fails
  retryably, what is the run's final status? → A: `cancelled` with reason
  `USER_CANCELLED`. The failed attempt stays recorded. The run passes through `retrying`
  to `cancelled` in one atomic change, so no new run transition is needed.
- Q: When a recurring schedule has both an older `retrying` run and a newer `pending`
  occurrence, which time is its "next run time" in 002's views? → A: The earliest due time
  among its `pending` and `retrying` runs, using the planned retry time for a `retrying`
  run.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Due runs execute on time, once, and are recorded (Priority: P1)

An operator creates a one-off task for a given time. At that time a worker picks the run
up and executes it with the stub executor. The run ends as `success` with the stub's
result. The schedule becomes `completed`. The operator opens the run and sees one attempt
with its due time, actual start time, finish time and delay. If the same run is delivered
twice, or two workers receive it at once, it still executes only once.

**Why this priority**: executing work on time is the purpose of the product, and "no
duplicate execution" is one of its core promises. Every other story builds on this one.

**Independent Test**: with the stub executor set to succeed, create one-off tasks due a
few seconds ahead, with each engine. Each run becomes `success` shortly after its due time,
has exactly one attempt with all times recorded, and its schedule becomes `completed`.
Deliver the same run again by hand, and from two workers at once: nothing executes a second
time.

**Acceptance Scenarios**:

1. **Given** an `active` one-off schedule with a `pending` run due at T, **When** T is
   reached, **Then** the run becomes `running` no earlier than T and then `success`. It has
   one attempt with number 1, due time T, a start time at or after T, a finish time, a delay
   (start − due) and outcome `success`. The schedule becomes `completed`.
2. **Given** a run that has already been claimed or has finished, **When** a delivery for it
   arrives again, **Then** nothing executes, no attempt is added, and the duplicate is
   logged as skipped.
3. **Given** two workers receive the same delivery at the same moment, **When** both
   process it, **Then** exactly one attempt is recorded and the executor runs once.
4. **Given** a schedule that is `paused` or `cancelled`, **When** a delivery for one of its
   runs arrives (because the withdrawal did not take effect in time), **Then** nothing
   executes and the run is left unchanged.
5. **Given** the stub executor takes longer than the schedule's timeout, **When** the
   timeout is reached, **Then** the attempt ends with outcome `timeout` and error code
   `TASK_TIMEOUT`, even if the executor ignores the request to stop. The failure flow of
   Story 2 then applies.
6. **Given** the operator lists the runs of a schedule (existing 002 view), **When** a run
   has been executed, **Then** its attempts appear with their recorded times, outcome, error
   code and correlation id.

---

### User Story 2 - Failed attempts are retried with backoff, then given up (Priority: P1)

A task fails. If the failure is temporary (retryable) and attempts remain, the system waits
a growing, slightly randomised delay and tries again. If the failure is permanent, or the
last allowed attempt fails, the run ends as `failed` with the last error. The operator can
see every attempt, its error and when the next try is planned.

**Why this priority**: retry with a configurable maximum is required by the brief, and
without it a single network blip loses work.

**Independent Test**: with a controlled clock and seeded randomness, script the stub to fail
in different ways. Check the number of attempts, the planned retry times, the final run
status and the recorded errors.

**Acceptance Scenarios**:

1. **Given** a schedule with 3 maximum attempts and a stub that fails retryably twice and
   then succeeds, **When** the run executes, **Then** it has 3 attempts (`failed`, `failed`,
   `success`) and ends as `success`. Between attempts it is `retrying` with a planned next
   attempt time.
2. **Given** a stub that always fails retryably, **When** the run executes with 3 maximum
   attempts, **Then** it makes exactly 3 attempts and ends as `failed` with the last error.
   A one-off schedule becomes `completed`.
3. **Given** a stub that fails with a permanent error on attempt 1, **When** the run
   executes, **Then** it ends as `failed` after that single attempt, with no retry.
4. **Given** the default retry settings (base 2 s, maximum 60 s), **When** attempts 1, 2 and
   3 fail retryably, **Then** the waits before attempts 2, 3 and 4 fall within 1–2 s, 2–4 s
   and 4–8 s respectively, and no wait ever exceeds 60 s.
5. **Given** the stub throws an unexpected error that it did not classify, **When** the
   attempt ends, **Then** the error is recorded as `EXECUTOR_ERROR`, treated as retryable,
   and the worker keeps running.
6. **Given** a schedule with 1 maximum attempt, **When** its attempt fails retryably,
   **Then** the run ends as `failed` with no retry.
7. **Given** a run is `retrying` and its schedule is paused, **When** the retry time
   arrives, **Then** the attempt does not start. After resume, the retry is handed off as
   002 defines (FR-032 of 002).
8. **Given** an attempt is executing and the operator cancels the schedule, **When** the
   attempt then fails retryably, **Then** no retry is planned: the run ends as `cancelled`
   with reason `USER_CANCELLED`, and the failed attempt stays recorded.

---

### User Story 3 - Recurring schedules keep firing, without pile-ups (Priority: P1)

An operator creates a task that runs every minute. Each occurrence runs at its time, and
the next one is always planned. If an occurrence is still running when the next one is due,
the new one is skipped rather than run in parallel. If the system was down for an hour, it
does not fire 60 times on return: it either runs one catch-up occurrence or skips straight
to the next time, according to the misfire policy.

**Why this priority**: recurring work is half the product. Without planning the next
occurrence, a cron schedule runs once and stops.

**Independent Test**: with a controlled clock, drive a recurring schedule through several
occurrences, a long-running occurrence, and a simulated outage, under each misfire policy.
Check which runs exist, their statuses and cancel reasons.

**Acceptance Scenarios**:

1. **Given** an `active` schedule "every minute" with a pending run at 10:00, **When** that
   run's first attempt starts, **Then** a new `pending` run at 10:01 is created and handed
   off. The 10:01 run exists exactly once, even if the 10:00 run is delivered twice.
2. **Given** the 10:00 run is still `running` at 10:01, **When** the 10:01 run is
   delivered, **Then** it becomes `cancelled` with reason `OVERLAP_SKIPPED`, no attempt is
   recorded for it, and a `pending` run at 10:02 is created.
3. **Given** the misfire policy `fire_once` and a recurring run planned at 09:00, **When** it
   is finally delivered at 10:00 after an outage, **Then** it executes once, and the next
   run is the first occurrence after 10:00. No run is created for the missed occurrences in
   between.
4. **Given** the misfire policy `skip` and the same situation, **When** the run is
   delivered at 10:00, **Then** it becomes `cancelled` with reason `MISFIRE_SKIPPED`
   without executing, and the next run is the first occurrence after 10:00.
5. **Given** either misfire policy and a one-off run that is badly late, **When** it is
   delivered, **Then** it executes: a one-off task is never skipped for being late.
6. **Given** a run that is only slightly late (within the misfire threshold), **When** it is
   delivered, **Then** it executes normally under either policy.
7. **Given** an older run of the schedule is `retrying` and the 10:01 run is `running`,
   **When** the older run's retry is delivered, **Then** it does not start. It stays
   `retrying` with a new planned retry time one backoff delay later, its attempt count is
   unchanged, and no attempt is recorded for the postponed try.
8. **Given** a recurring schedule in a timezone with daylight saving, **When** the next
   occurrence is planned across a clock change, **Then** it follows 002's rules: a skipped
   local time does not fire that day and a repeated local time fires once.

---

### User Story 4 - Work survives crashes, restarts and engine switches (Priority: P2)

A worker crashes in the middle of a run. Another worker, or the same one after restart,
notices the abandoned run, records the attempt as stalled and retries or fails it. When a
worker starts, it re-submits every run that should be waiting, including runs whose hand-off
failed earlier and runs that were handed to the other engine before a switch. Nothing is
lost and nothing runs twice.

**Why this priority**: the database is the source of truth, and this story makes that
promise real. It ranks below Stories 1–3 because it protects behaviour they define.

**Independent Test**: kill a worker while a run executes, then let recovery run. Restart
the worker after creating runs while it was down. Switch engines between restarts. Run two
workers against the same runs. Check that every run reaches the expected final status with
exactly one execution per attempt.

**Acceptance Scenarios**:

1. **Given** a run has been `running` for longer than its timeout plus the stall grace
   period, **When** stalled-run recovery runs, **Then** the current attempt ends with
   outcome `stalled` and error `RUN_STALLED` (retryable), and the failure flow of Story 2
   applies.
2. **Given** an attempt was recovered as stalled, **When** its original executor finishes
   later and reports a result, **Then** the result is discarded and logged. The run keeps
   the outcome decided by recovery.
3. **Given** `pending` and `retrying` runs exist in storage but are not known to the engine
   (the api hand-off failed, the engine's data was lost, or the engine was switched),
   **When** a worker starts, **Then** every such run of an `active` schedule is handed to
   the active engine and later executes.
4. **Given** runs that are already handed off, **When** resync runs again, **Then** no run
   is delivered twice because of it.
5. **Given** an `active` recurring schedule that has no pending run (for example after a
   crash between steps), **When** resync runs, **Then** the next occurrence is created and
   handed off.
6. **Given** runs of `paused`, `cancelled` or `completed` schedules, **When** resync runs,
   **Then** none of them is handed off.
7. **Given** two workers share the same engine, **When** 100 runs fall due, **Then** each
   run executes exactly once in total, and the work is spread across both workers.

---

### User Story 5 - Maintainers choose the engine and both behave the same (Priority: P2)

A maintainer sets `SCHEDULER_ENGINE` to `bullmq` or `db` and starts the stack. The api and
the worker both use that engine. Readiness reports whether the engine is reachable. One
shared contract suite runs against both engines and must pass for both.

**Why this priority**: interchangeable engines are a design commitment of the project, and
the contract suite is what keeps them honest. It ranks below Stories 1–4 because a single
working engine already delivers user value.

**Independent Test**: run the contract suite against each engine. Start the full stack
once with each setting and run the main flows (create → run → success, retry → failed).

**Acceptance Scenarios**:

1. **Given** `SCHEDULER_ENGINE=db`, **When** the stack starts, **Then** api and worker both
   use the database-polling engine, and a created task runs on time.
2. **Given** `SCHEDULER_ENGINE` set to an unknown value, **When** a process starts, **Then**
   it stops at startup with a clear configuration error.
3. **Given** the active engine's backing service is unreachable, **When** readiness is
   checked, **Then** it reports "not ready". Creating a task still succeeds, and the run is
   handed off by resync once the engine is back.
4. **Given** the engine contract suite, **When** it runs against each engine, **Then**
   every scenario passes for both (FR-040).

---

### User Story 6 - Workers stop cleanly (Priority: P3)

A maintainer stops or redeploys the worker. It stops taking new work, lets the attempts in
progress finish (within a limit), and exits. Work that had not started is left for the next
worker. Attempts cut off by the limit are recovered as stalled later.

**Why this priority**: required for safe deploys, but the system is already correct without
it, thanks to stalled-run recovery (Story 4). A clean stop only avoids needless retries.

**Independent Test**: start several long stub attempts, send the stop signal, and observe
what finishes, what is left, and how the process exits.

**Acceptance Scenarios**:

1. **Given** two attempts in progress that finish within the shutdown limit, **When** the
   worker receives the stop signal, **Then** it accepts no new delivery, both attempts
   finish and are recorded, and the process exits successfully.
2. **Given** an attempt that would outlast the shutdown limit, **When** the limit is
   reached, **Then** the worker exits anyway, the run stays `running` in storage, and a
   later stalled-run recovery handles it.
3. **Given** runs due during the shutdown, **When** the worker stops, **Then** they stay
   handed off (or `pending` in storage) and are executed by the next worker.

---

### Edge Cases

- **Delivery for an outdated attempt**: a delivery whose attempt number is not the run's
  next expected attempt (for example an old attempt-1 delivery after the run moved to
  attempt 2) is a no-op.
- **Run or schedule missing**: a delivery for an unknown run is a no-op, logged as a
  warning.
- **Cancel during execution**: the executing attempt is not interrupted. On success the
  run becomes `success`. A one-off schedule stays `cancelled`, because cancelled is final.
- **Pause during execution of a one-off**: on success or final failure, the one-off
  schedule becomes `completed` (`paused → completed`), since it has nothing left to run. If
  the attempt fails retryably instead, the run is held as `retrying` and the schedule stays
  `paused` (FR-020).
- **Pause during execution of a recurring run**: the attempt finishes. The next occurrence
  (already planned at start) is held by the pause, as 002 defines.
- **Overlap with a retrying run**: only a run in `running` counts as "still running". A
  previous run that is `retrying` (waiting between attempts) does not cause a new
  occurrence to be skipped.
- **Retry of an older run while a newer run executes**: the retry is postponed by one
  backoff delay, as often as needed, without using up an attempt (FR-009). Two runs of one
  schedule never execute at the same time.
- **Retry and first attempt racing**: when an older run's retry and a newer run's first
  attempt are delivered at the same moment, exactly one of them starts. The other is
  skipped or postponed by the overlap rule (FR-011).
- **Backlog lateness**: a run delayed because every worker slot was busy is late in the
  same way as after an outage. If the delay passes the misfire threshold, the misfire policy
  applies.
- **Next occurrence already exists**: creating the next run is a no-op when a run for that
  schedule and time already exists. It is not an error.
- **Engine unreachable**: hand-offs fail and runs stay `pending`/`retrying` in storage.
  Readiness reports "not ready". The worker logs the outage, keeps running, and resync
  hands the runs off once the engine is back.
- **Database unreachable during a delivery**: the run cannot be claimed. The delivery is
  not treated as handled, and the engine delivers it again later.
- **Database unreachable when an attempt finishes**: the result cannot be stored. The run
  stays `running` and is recovered as stalled.
- **Executor ignores the stop request after a timeout**: the attempt is recorded as timed
  out at the deadline. A result arriving later is discarded.
- **Clock differences between processes**: delay can be slightly negative if hosts'
  clocks differ. The measured value is recorded as is, and nothing is rejected because of
  it.
- **Shutdown signal while idle**: the worker exits at once.
- **Very large resync**: thousands of pending runs are re-submitted without stopping due
  runs from executing in the meantime.

## Requirements *(mandatory)*

### Functional Requirements

**Engines and delivery**

- **FR-001**: The system MUST offer two engines, a queue-based engine (BullMQ) and a
  database-polling engine. Exactly one is active, chosen once at process start by
  `SCHEDULER_ENGINE` (`bullmq` or `db`, default `bullmq`). The api and the worker MUST use
  the same engine. An invalid value MUST stop the process at startup with a configuration
  error.
- **FR-002**: The active engine MUST deliver every handed-off attempt to a worker at or
  after its due time, never before, and at least once. A hand-off whose due time has
  already passed MUST be delivered as soon as possible.
- **FR-003**: Both engines MUST meet every obligation of 002's scheduler hand-off contract:
  - handing off the same run and attempt again with the same due time is a no-op;
  - with a different due time, it replaces the earlier hand-off;
  - withdrawing a run removes every pending delivery of it, and is harmless for an
    unknown run;
  - a run withdrawn and handed off again becomes deliverable again.
- **FR-004**: An engine MUST NOT hold any state that cannot be rebuilt from the database.
  Losing the engine's own data MUST lose no work, because resync (FR-027) re-creates it.
- **FR-005**: The api MUST hand off runs to the active engine. This replaces the
  placeholder hand-off used in 002, so runs created, pushed or resumed through the api are
  delivered.
- **FR-006**: Each worker MUST execute at most a configured number of attempts at the same
  time (default 5). Deliveries beyond that wait until a slot is free.
- **FR-007**: Several workers MAY run at the same time against the same engine. Under
  normal operation each delivery MUST be handled by one worker. A duplicate delivery MUST
  be harmless (FR-008, FR-011).

**Execution**

- **FR-008**: On each delivery, the system MUST first check that the run is eligible:
  - the run exists;
  - its schedule is `active`;
  - the run is `pending` or `retrying`;
  - the delivered attempt number is the run's next attempt (attempt count + 1).
  If any check fails, the delivery MUST be acknowledged as a no-op. Nothing changes, no
  attempt is recorded, and the skip is logged with its reason.
- **FR-009**: **Overlap**: two runs of the same schedule MUST never be `running` at the
  same time. Before any attempt of a recurring run starts, if another run of the same
  schedule is `running`:
  - **first attempt**: this run MUST become `cancelled` with reason `OVERLAP_SKIPPED`,
    with no attempt recorded, and the next occurrence MUST be created (FR-022);
  - **retry**: this run MUST stay `retrying`. Its planned retry time MUST move to now plus
    one backoff delay (FR-019, computed for its last failed attempt), and the same attempt
    number MUST be handed off again for that time. No attempt is recorded and the attempt
    count does not change. This repeats for as long as the overlap lasts.
  Overlap is not checked for one-off runs, which have only one run.
- **FR-010**: **Misfire**: before the first attempt of a run starts, if the current time
  is later than the run's planned time by more than the misfire threshold (default 60 s),
  the misfire policy applies (global setting, default `fire_once`):
  - `fire_once`: the run executes now, once;
  - `skip`: a recurring run becomes `cancelled` with reason `MISFIRE_SKIPPED`, with no
    attempt recorded, and the next occurrence is created (FR-022);
  - a one-off run always executes, under either policy.
  This is the only place the misfire rule is applied, whatever made the run late. Resync
  (FR-027) hands late runs off without judging them. Misfire is not checked for retries.
- **FR-011**: **Claim**: an eligible run MUST move to `running` only if it is still in the
  exact state it was checked in. When several deliveries race, exactly one MUST win. The
  others MUST be no-ops. The claim, and the creation of the attempt record, MUST be one
  atomic change. For a recurring schedule, the overlap check (FR-009) and the claim MUST
  also be atomic with respect to the schedule's other runs, so two runs of one schedule
  cannot both start.
- **FR-012**: Each attempt record MUST hold:
  - attempt number;
  - due time: the run's planned time for attempt 1, the planned retry time for later
    attempts (the latest one, if the retry was postponed by overlap);
  - start time and delay in milliseconds (start − due);
  - finish time (once finished);
  - outcome: `running`, then `success`, `failed`, `timeout` or `stalled`;
  - error code and message (on failure);
  - its own new correlation id.
- **FR-013**: When the first attempt of a recurring run is claimed, the next occurrence
  MUST be created (FR-022) in the same atomic change, and handed off after it is stored. A
  long-running occurrence therefore never delays the next one.
- **FR-014**: The executor MUST receive the run's task type and payload, the run id, the
  attempt number and a stop signal. Every attempt MUST be limited by the schedule's stored
  timeout. When the timeout is reached:
  - the stop signal is raised;
  - the attempt ends with outcome `timeout` and error `TASK_TIMEOUT`, which is retryable;
  - the system stops waiting, even if the executor ignores the signal.
- **FR-015**: On success, as one atomic change:
  - the attempt ends with outcome `success` and its finish time;
  - the run becomes `success` and stores the executor's result;
  - a one-off schedule becomes `completed`, if it is `active` or `paused` (the latter is a
    new `paused → completed` transition). A `cancelled` schedule stays `cancelled`.
- **FR-016**: Executor failures MUST carry an error code, a message and a retryable flag.
  An error the executor did not classify MUST be recorded as `EXECUTOR_ERROR`, retryable.
  No executor error MUST crash the worker.
- **FR-017**: Every write that finishes an attempt MUST apply only if the run is still
  `running` with the same attempt number. Otherwise the result is discarded and logged as
  a late result.

**Retry**

- **FR-018**: When an attempt ends with outcome `failed`, `timeout` or `stalled`:
  - if the error is retryable and attempts used < maximum attempts: the run becomes
    `retrying`, stores the error as its last error and a planned next attempt time (now +
    backoff, FR-019), and the next attempt is handed off for that time;
  - otherwise: the run becomes `failed` with the last error, and a one-off schedule becomes
    `completed` (same rule as FR-015).
  The attempt ending and the run change MUST be one atomic change.
- **FR-019**: **Backoff**: after failed attempt number n, the wait MUST be a random value
  between d/2 and d, where d = min(maximum delay, base delay × 2^(n−1)). Defaults: base
  delay 2 s, maximum delay 60 s. Randomness MUST be replaceable by a seeded source in tests.
- **FR-020**: If the schedule is `paused` when an attempt fails retryably, the run MUST
  become `retrying` but MUST NOT be handed off. Resume handles it as 002 defines. If the
  schedule is `cancelled`, no retry is planned: the run MUST end as `cancelled` with reason
  `USER_CANCELLED` (via `retrying`, in the same atomic change as the attempt ending), and
  the failed attempt stays recorded. A non-retryable failure, or the last allowed attempt,
  still ends the run as `failed`, whatever the schedule's status.
- **FR-021**: If handing off a retry fails, the run MUST stay `retrying` in storage, the
  failure MUST be logged, and resync (FR-027) MUST hand it off later.

**Recurring schedules**

- **FR-022**: The next occurrence of a recurring schedule MUST be the first cron
  occurrence strictly after the later of (the current run's planned time, the current
  time), in the schedule's timezone, following 002's daylight-saving rules. It is created
  as a `pending` run and handed off. If a run for that schedule and time already exists,
  nothing is created and no error is raised. Missed occurrences in between are never
  created.
- **FR-023**: The next occurrence MUST be created only for `active` recurring schedules,
  and only when: a first attempt is claimed (FR-013), a run is skipped for overlap (FR-009)
  or misfire (FR-010), or resync repairs a schedule (FR-028). One-off schedules never get a
  second run.
- **FR-024**: An `active` recurring schedule MUST have exactly one `pending` run at any
  time, except during the atomic changes above. It MAY additionally have older runs that
  are `running` or `retrying`.

**Stalled-run recovery**

- **FR-025**: Periodically (default every 60 s), the system MUST find runs that have been
  `running` for longer than the schedule's timeout plus a stall grace period (default
  30 s). For each, the current attempt MUST end with outcome `stalled` and error
  `RUN_STALLED` (retryable), with the recovery time as its finish time, and FR-018 applies.
  This MUST be conditional on the run still being `running` with the same attempt.
- **FR-026**: Recovery MUST be safe to run in several workers at once. A stalled run is
  recovered exactly once.

**Resync**

- **FR-027**: On worker startup and then periodically (default every 60 s), the system
  MUST hand off to the active engine:
  - every `pending` run of an `active` schedule, as its next attempt, due at its planned
    time;
  - every `retrying` run of an `active` schedule, as its next attempt, due at its planned
    retry time.
  Resync MUST NOT cause a duplicate delivery of a run that is already handed off (FR-003).
  Runs of `paused`, `cancelled` and `completed` schedules MUST NOT be handed off.
- **FR-028**: Resync MUST create the next occurrence (FR-022) for every `active` recurring
  schedule that has no `pending` run.
- **FR-029**: Resync MUST NOT stop due runs from being executed while it is in progress.
  It MUST report how many runs it handed off and how many schedules it repaired.

**Graceful shutdown**

- **FR-030**: On a termination signal the worker MUST:
  - stop accepting new deliveries at once;
  - wait for attempts in progress to finish or reach their timeout, up to a shutdown limit
    (default 30 s);
  - stop its periodic jobs, close its connections and exit successfully.
  Deliveries not yet started MUST remain available to the next worker. Attempts still in
  progress at the limit MUST be left `running` in storage, for stalled-run recovery.

**Stub executor**

- **FR-031**: In the running system, one stub executor MUST serve all four task types. It
  completes successfully at once and returns a result that identifies it as a stub, with
  the task type, run id and attempt number. Real task behaviour is feature 004.
- **FR-032**: For tests, a scriptable stub MUST let each attempt: succeed with a given
  result, fail retryably, fail permanently, run past its timeout, ignore the stop signal,
  or throw an unclassified error.

**Observability and health**

- **FR-033**: Every record of run activity MUST carry the attempt's correlation id, the
  schedule's origin correlation id, the schedule id, the run id, the attempt number, the
  engine name and an event name. One request can thus be traced from the api through the
  engine to the worker.
- **FR-034**: Each of these MUST produce one structured log record: delivery skipped (with
  reason), overlap skip, misfire skip, attempt started, succeeded, failed, timed out, retry
  planned, run failed for good, stalled run recovered, late result discarded, next
  occurrence created, hand-off failed, resync finished (with counts), shutdown started and
  finished.
- **FR-035**: Readiness of the api and the worker MUST report "not ready" when the active
  engine is unreachable, in addition to the database check from 001.
- **FR-036**: An outage of the engine or the database MUST NOT crash the worker. It is
  logged, and normal operation resumes when the dependency returns.

**Configuration**

- **FR-037**: The new settings MUST be validated at startup like the existing ones, and
  documented in the example environment file:

  | Setting | Default | Applies to |
  |---|---|---|
  | engine (`SCHEDULER_ENGINE`) | `bullmq` | api, worker |
  | worker concurrency | 5 | worker |
  | retry base delay / maximum delay | 2 s / 60 s | worker |
  | stall grace period | 30 s | worker |
  | resync and recovery interval | 60 s | worker |
  | misfire policy / threshold | `fire_once` / 60 s | worker |
  | shutdown limit | 30 s | worker |
  | polling interval (database engine) | 1 s | worker |

**Verification**

- **FR-038**: Retry, backoff, timeout, overlap, misfire, next-occurrence and stall rules
  MUST be decided outside the engines, so they behave identically with both. Engines MUST
  NOT use their own retry, repeat or scheduling features to implement them.
- **FR-039**: These rules MUST be verifiable with a controlled clock and seeded randomness,
  without real waiting.
- **FR-040**: One shared engine contract suite MUST run against both engines, and every
  scenario MUST pass for both:
  1. delivers at or after the due time, within the engine's tolerance;
  2. never delivers before the due time;
  3. handing off the same run and attempt twice gives one delivery; with a new due time, it
     is delivered at the new time only;
  4. a withdrawn run is not delivered, and handing it off again makes it deliverable;
  5. with two consumers, each delivery is handled by exactly one;
  6. a consumer that dies mid-delivery leads to a re-delivery;
  7. stopping waits for deliveries in progress, and accepts no new ones;
  8. handed-off deliveries survive a restart of the consumer;
  9. health reports the engine as reachable or not.
- **FR-041**: End-to-end tests MUST cover, for both engines: create → run → success,
  retry → failed, two workers without duplicate execution, and restart with resync.
- **FR-042**: No HTTP endpoint is added or changed. Runs and attempts are visible through
  002's existing views. The README MUST explain how to run the stack and the tests with
  each engine.
- **FR-043**: A schedule's "next run time" (002 FR-025, also used to sort lists) MUST be,
  while the schedule is `active`, the earliest due time among its `pending` and `retrying`
  runs: the planned time of a `pending` run, the planned retry time of a `retrying` run.
  Otherwise it is none, as before. This refines 002's rule for schedules with more than
  one open run. The response shape does not change.

### Key Entities *(include if feature involves data)*

- **Run** (from 002, now executed): one planned execution of a schedule. Moves through
  `pending` → `running` → `success` | `retrying` | `failed`, or to `cancelled` with a
  reason (`USER_CANCELLED`, `PAUSED`, `OVERLAP_SKIPPED`, `MISFIRE_SKIPPED`). Holds its
  attempt count, planned next attempt time while `retrying`, result and last error.
- **Attempt** (created by this feature): one try of a run. Holds number, due time, start
  time, finish time, delay, outcome (`running`, `success`, `failed`, `timeout`, `stalled`),
  error code and message, and its own correlation id.
- **Delivery**: the engine's notice that a run's attempt is due: run identity, attempt
  number, due time, correlation id of the request that caused it. Delivered at least once.
- **Engine**: the mechanism that holds hand-offs and delivers them on time. Two kinds,
  one active.
- **Executor**: the component that performs a task of a given type and reports a result or
  a classified error. A stub in this feature.
- **Task Error**: code, message and retryable flag, produced by an executor or by the
  system (`TASK_TIMEOUT`, `RUN_STALLED`, `EXECUTOR_ERROR`).
- **Policies**: retry (maximum attempts per schedule, backoff settings), timeout (per
  schedule), misfire (global), overlap (fixed rule), stall grace (global).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Under normal load (no more due runs than free worker slots), with either
  engine, 95% of attempts start within 2 seconds of their due time and 100% within 5
  seconds. No attempt ever starts before its due time.
- **SC-002**: With two workers and 200 runs, each delivered at least twice, every attempt
  executes exactly once: zero duplicate executions.
- **SC-003**: After a worker restart, an engine switch, or the loss of the engine's own
  data, 100% of `pending` and `retrying` runs of active schedules execute, within one resync
  interval plus the delivery tolerance. Zero runs are lost.
- **SC-004**: 100% of retries are planned within the backoff bounds, and no run ever
  exceeds its maximum attempts.
- **SC-005**: An attempt that exceeds its timeout is recorded as timed out within 1 second
  of the deadline, in 100% of cases, including when the executor ignores the stop request.
- **SC-006**: A run abandoned by a crashed worker is recovered within its timeout plus the
  stall grace plus one recovery interval, in 100% of cases.
- **SC-007**: A recurring "every minute" schedule after a 1-hour outage produces at most 1
  catch-up execution under `fire_once` and 0 under `skip`, never 60.
- **SC-008**: Every scenario of the engine contract suite passes for both engines.
- **SC-009**: 100% of attempts have a due time, start time, delay and outcome recorded, and
  100% of finished attempts have a finish time.
- **SC-010**: When the worker is stopped, every attempt that finishes within the shutdown
  limit is recorded, and the process exits within the limit plus 5 seconds.
- **SC-011**: Any run can be traced from the request that created it to each of its
  attempts, using only the correlation ids in the logs.

## Assumptions

### Taken from `docs/requirements.md` (reference notes)

Each item below is adopted from the reference notes and is not decided by the user's
request. `/speckit-clarify` can confirm or change them.

| # | Assumption | Source in `docs/requirements.md` |
|---|---|---|
| A1 | A scheduler runs jobs on time, retries on failure, and logs the actual execution time. | §2 FR03 |
| A2 | Each attempt stores due time, start time, finish time and delay. | §4 "Actual run time" |
| A3 | Retry uses exponential backoff with jitter. The maximum attempts come from a system default and can be overridden per schedule. Errors are classified retryable or permanent, and permanent errors fail immediately. | §4 "Retry", §3 NFR04 |
| A4 | Every task has a timeout, a default per task type, overridable per schedule, enforced by a stop signal. | §4 "Timeout", §3 NFR04 |
| A5 | Misfire policy `fire_once` (default) runs once immediately; `skip` moves on to the next occurrence. | §4 "Misfire" |
| A6 | Overlap: a recurring occurrence that comes while the previous one still runs is skipped and recorded as `cancelled` with reason `OVERLAP_SKIPPED`. | §4 "Overlap" |
| A7 | A run stuck in `running` past its timeout plus a grace period counts as a failed attempt (retry or fail). | §4 "Stuck runs" |
| A8 | Two interchangeable engines (BullMQ, DB polling), chosen globally by `SCHEDULER_ENGINE`. | §4 "Engines" |
| A9 | Run statuses are `pending`, `running`, `retrying`, `success`, `failed`, `cancelled`. | §4 "Status sets", §2 |
| A10 | A run executes once even if delivered twice, through a conditional start. | §4 "Idempotency" (third layer) |
| A11 | Every job carries a correlation id in logs. | §3 NFR02 |
| A12 | The system runs with Docker Compose. | §3 NFR07 |

### Other assumptions (reasonable defaults chosen for this spec)

- **Scope boundaries**: these are out of scope:
  - real task executors, file upload and result shapes per task type (feature 004);
  - dashboard screens (feature 005);
  - any new or changed HTTP endpoint (002's views already show runs and attempts).
- **Stub executor**: in the running stack, every task completes successfully at once with a
  stub result. There is no way to make the running stack fail on purpose. Failure paths are
  shown by tests using the scriptable stub.
- **Numbers taken from the reference notes** (`docs/architecture.md` §8, not
  `docs/requirements.md`): concurrency 5, retry base 2 s and maximum 60 s, stall grace 30 s,
  resync interval 60 s, misfire threshold 60 s, polling interval 1 s. Run-level error codes
  `TASK_TIMEOUT`, `RUN_STALLED` and `EXECUTOR_ERROR` come from `docs/api-contract.md` §5.
  The 30 s shutdown limit and the backoff formula (FR-019) were chosen here.
- **Overlap rule is fixed**, with no setting, because the reference notes name only one
  value (skip). Only a `running` run counts as overlapping. A new occurrence is skipped; a
  retry is postponed (Clarifications 2026-12-04). The reference notes only cover the new
  occurrence; postponing retries extends them.
- **Misfire is decided at start time only** (Clarifications 2026-12-04), so it works the
  same with both engines and whatever caused the delay (outage or backlog). The reference
  notes apply it in resync (`docs/architecture.md` §7). This is a deliberate deviation, and
  the plan MUST update that section.
- **One-off runs are never misfire-skipped**: skipping the only occurrence would silently
  drop the task.
- **One-off completion from `paused`** (Clarifications 2026-12-04): a one-off schedule
  paused while its run executes becomes `completed` when the run ends. This adds a
  `paused → completed` transition that the reference state machine
  (`docs/architecture.md` §3) and 002's domain model lack. The plan MUST update both.
- **Retryable failure after cancel** (Clarifications 2026-12-04): the run ends as
  `cancelled` (`USER_CANCELLED`), the result the cancel would have had a moment later. The
  failed attempt stays recorded.
- **Next occurrence is planned at claim time** (FR-013), as in the reference notes, so a
  long run never delays the next one. That is what makes overlap possible.
- **Clocks**: hosts are assumed to keep synchronised clocks. Small differences only affect
  the recorded delay.
- **Delivery precision**: the database engine's precision is bounded by its polling
  interval. SC-001 is set so that both engines can meet it with default settings.
- **Shutdown limit**: attempts longer than the limit are cut off on stop and recovered as
  stalled. The container stop timeout is expected to exceed the shutdown limit; the plan
  sets it.
- **Engine selection** is global for the whole deployment, never per schedule.
- **Next run time with several open runs** (Clarifications 2026-12-04): 002 assumed a
  schedule has at most one `pending` or `retrying` run. FR-043 refines its rule. The plan
  MUST check that 002's read side and its tests follow the refined rule.
- **Dependencies**: this feature relies on 001 (configuration validation, logging,
  correlation ids, readiness, clock and id ports) and 002 (schedules, runs, attempts storage,
  hand-off contract, pause/resume rules, cron evaluation).
