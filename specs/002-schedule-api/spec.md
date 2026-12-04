# Feature Specification: Schedule API

**Feature Branch**: `002-schedule-api`

**Created**: 2026-12-04

**Status**: Planned

**Input**: User description: "Let users and external systems create scheduled tasks (one-off or cron), push tasks idempotently, list and inspect tasks and their runs, and cancel, pause or resume them. Validate payloads per task type. Running tasks is out of scope; created runs are only handed to the scheduler port. Use docs/requirements.md as background; it is reference material, not a spec. List any assumption you take from it explicitly."

## Overview

This feature lets people and other systems put work on the schedule and manage it. It does
not run any work. A caller describes a task (what kind of task, its input, and when it should
happen) and the system:

- checks that the input is valid for that kind of task, and refuses it otherwise;
- stores the task definition (a **schedule**) and its first planned execution (a **run**);
- hands that run to the scheduler, which a later feature (003) turns into actual execution;
- lets callers find, inspect, pause, resume and cancel schedules.

There are two kinds of callers:

- **Operators** use the dashboard or the API directly to create and manage schedules.
- **External systems** (for example an ERP) push tasks automatically. They may send the same
  request more than once, because of their own retries or network failures. The system must
  never create duplicate work because of that.

## Clarifications

### Session 2026-12-04

- Q: What does pause do with the upcoming run, given that at most one run may exist per
  schedule and planned time? → A: Pause keeps the run in its current status (`pending` or
  `retrying`) and withdraws it from the scheduler. Resume hands the same run off again:
  - if its time is still ahead, at that time;
  - if its time passed, a one-off run is due immediately;
  - if its time passed, a recurring run is cancelled with reason `PAUSED` and a new run is
    created at the next occurrence.
  This replaces the reference design, in which pause cancelled the run.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Create a one-off or recurring task (Priority: P1)

An operator wants a task to happen either once at a given moment ("send this email tomorrow
at 09:00") or repeatedly ("import this file every weekday at 08:00 Vietnam time"). They submit
the task type, its input and its timing. The system checks the input against the rules of
that task type. If anything is wrong, it reports every problem at once with the field it
concerns. If everything is valid, it stores the schedule, plans the first run, hands that run
to the scheduler, and answers with the schedule and the time of its next run.

**Why this priority**: it is the core of the product. Nothing can be listed, paused or run
until a schedule exists.

**Independent Test**: submit one valid task of each of the four types, once as one-off and
once as recurring, then submit a set of invalid ones. Valid tasks are stored with one planned
run each and appear at the scheduler hand-off. Invalid tasks are refused with all violations
listed, and nothing is stored or handed off for them.

**Acceptance Scenarios**:

1. **Given** a valid email task with a one-off time one hour in the future, **When** the
   operator creates it, **Then** the schedule is stored as `active`, it has exactly one run
   in `pending` due at that time, the run is handed to the scheduler once, and the response
   shows the schedule with its next run time.
2. **Given** a valid file-read task with the recurring expression "every weekday at 08:00"
   and the timezone `Asia/Ho_Chi_Minh`, **When** the operator creates it on a Saturday,
   **Then** the first run is due on the next Monday at 08:00 Vietnam time (01:00 UTC), and
   only that one run exists.
3. **Given** a recurring task with no timezone, **When** it is created, **Then** the default
   timezone is applied and shown in the response.
4. **Given** a one-off time that is now or in the past, **When** the operator creates the
   task, **Then** it is refused with `SCHEDULE_IN_PAST` and nothing is stored.
5. **Given** a request with both a one-off time and a recurring expression, or neither,
   **When** it is submitted, **Then** it is refused with `VALIDATION_ERROR`.
6. **Given** a recurring expression that cannot be parsed, or that never fires (for example
   "30 February"), **When** it is submitted, **Then** it is refused with
   `INVALID_CRON_EXPRESSION`.
7. **Given** a task type the system does not know, **When** it is submitted, **Then** it is
   refused with `UNSUPPORTED_TASK_TYPE`.
8. **Given** an email task with an invalid recipient address, an empty subject and an
   unexpected extra field, **When** it is submitted, **Then** it is refused with
   `VALIDATION_ERROR` and the response lists all three problems, each with its field path.
9. **Given** a file task whose path is absolute or climbs out of the allowed area (for example
   `../../etc/passwd`), **When** it is submitted, **Then** it is refused with
   `VALIDATION_ERROR` and nothing is stored.
10. **Given** a valid task, **When** the hand-off to the scheduler fails, **Then** the task
    is still created and the caller still gets a success answer. The run stays `pending` in
    storage, so it can be handed off again later, and the failure is logged.
11. **Given** the operator sends an optional idempotency key with the create request,
    **When** they send the same request again with the same key, **Then** the existing
    schedule is returned as a replay and nothing new is created (same rules as Story 2).

---

### User Story 2 - Push tasks from an external system without duplicates (Priority: P1)

An external system sends tasks to a dedicated entry point. Each push carries an idempotency
key chosen by the sender and the sender's name (source). If the same push arrives again (a
retry, a duplicated message, two concurrent deliveries), the system returns the schedule it
already created, marked as a replay, and creates nothing new. If the sender reuses a key for
a different task, the system refuses the push and leaves the original untouched.

**Why this priority**: duplicate prevention is one of the core promises of the product. An
external system that cannot retry safely cannot be integrated.

**Independent Test**: push the same request many times, sequentially and concurrently. Then
push a different request with the same key. Exactly one schedule and one first run exist.
Every repeat is answered as a replay, and the different request is refused as a conflict.

**Acceptance Scenarios**:

1. **Given** a new key, **When** an external system pushes a valid task, **Then** the
   schedule is created with the key and source recorded, its first run is handed to the
   scheduler, and the answer says "accepted".
2. **Given** a schedule created by a push with key K, **When** the same request with key K is
   pushed again, **Then** the answer is the existing schedule in its current state, marked
   as a replay. No schedule or run is created and nothing new is handed to the scheduler.
3. **Given** a schedule created with key K, **When** a request with key K but a different
   payload, timing, task type, overrides or source is pushed, **Then** it is refused with
   `IDEMPOTENCY_KEY_CONFLICT` and the existing schedule is unchanged.
4. **Given** 20 identical pushes with a new key arrive at the same time, **When** all are
   processed, **Then** exactly one schedule and one first run exist. One answer is
   "accepted" and the other 19 are replays.
5. **Given** a one-off push with key K whose time has passed since it was first accepted,
   **When** the same request is pushed again, **Then** it is answered as a replay. It is not
   refused as "in the past".
6. **Given** a schedule with key K has been cancelled, **When** the same request with key K
   is pushed again, **Then** it is answered as a replay showing the `cancelled` schedule. It
   is not re-created.
7. **Given** a push without a key or without a source, **When** it is submitted, **Then** it
   is refused with `VALIDATION_ERROR`.
8. **Given** the same request pushed twice where only the order of fields in the payload
   differs, **When** the second arrives, **Then** it is treated as the same request (replay).

---

### User Story 3 - Find and inspect tasks and their runs (Priority: P2)

An operator wants to see what is scheduled. They list schedules page by page, filter them by
status, task type, source or the status of their last run, and sort them by creation time or
next run time. They open one schedule to see its full input, timing, settings and its most
recent runs. They can page through all runs of a schedule, each with its status, planned
time, attempts, result, last error and, if cancelled, why.

**Why this priority**: without visibility, operators cannot tell what will happen or what
happened. It ranks below Stories 1–2 because it reads data those stories create.

**Independent Test**: create a known set of schedules across types, statuses and sources.
Each filter, sort order and page returns exactly the expected schedules and counts. The
detail and run views show the stored values.

**Acceptance Scenarios**:

1. **Given** 45 schedules, **When** the operator asks for page 2 with 20 per page, **Then**
   they get items 21–40 and a total of 45.
2. **Given** schedules of several types and statuses, **When** the operator filters by
   type `EMAIL` and status `paused`, **Then** only paused email schedules are returned and
   the total counts only those.
3. **Given** schedules pushed by sources `erp` and `crm`, **When** the operator filters by
   source `erp`, **Then** only schedules pushed by `erp` are returned.
4. **Given** no sort is requested, **When** the operator lists schedules, **Then** the
   newest are first. **When** they sort by next run time ascending, **Then** the soonest are
   first and schedules with no next run come last.
5. **Given** each listed schedule, **When** the operator reads it, **Then** they see its id,
   type, status, timing, source (if pushed), overrides, creation time, next run time (or
   none) and a summary of its last run (or none). The full payload is not included in the
   list.
6. **Given** an existing schedule, **When** the operator opens its detail, **Then** they see
   everything in the list item plus the full payload and its 5 most recent runs.
7. **Given** a schedule with several runs, **When** the operator lists its runs, **Then**
   they are returned page by page, most recent planned time first, each with its attempts.
   Until the execution feature exists, the attempt list is empty.
8. **Given** an id that does not exist, **When** the operator asks for detail or runs,
   **Then** the answer is `SCHEDULE_NOT_FOUND`. **Given** a malformed id, **Then** the
   answer is `VALIDATION_ERROR`.
9. **Given** an invalid filter value, page number or page size above 100, **When** the
   operator lists schedules, **Then** the answer is `VALIDATION_ERROR`.

---

### User Story 4 - Pause, resume and cancel tasks (Priority: P2)

An operator needs to stop a task temporarily (maintenance window), restart it later, or stop
it for good. Pausing stops future runs from being delivered until the schedule is resumed.
Resuming plans the next run again. Cancelling is final. A request that does not make sense
for the current state (resuming an active schedule, pausing a cancelled one) is refused, and
the state is left unchanged.

**Why this priority**: required by the brief and essential for operating the system. It
ranks below Stories 1–2 because it acts on schedules that must exist first.

**Independent Test**: create schedules and apply every action from every status. Allowed
actions change the status and the runs as described. Forbidden actions are refused with
`INVALID_STATE_TRANSITION` and change nothing.

**Acceptance Scenarios**:

1. **Given** an `active` schedule with a pending run, **When** the operator pauses it,
   **Then** the schedule becomes `paused`, its next run time shows none, and the run stays
   `pending` but is withdrawn from the scheduler. No run of it may start while it is
   paused.
2. **Given** a `paused` schedule (one-off or recurring) whose held run's planned time is
   still in the future, **When** the operator resumes it, **Then** it becomes `active`, and
   the same run is handed to the scheduler again, due at its original time. No new run is
   created.
3. **Given** a `paused` recurring schedule whose held run's planned time passed while it was
   paused, **When** the operator resumes it, **Then** that run becomes `cancelled` with
   reason `PAUSED`. A new pending run is created at the first occurrence strictly after the
   moment of resuming and handed to the scheduler. The schedule has exactly one pending run.
4. **Given** a `paused` one-off schedule whose time passed while it was paused, **When** the
   operator resumes it, **Then** it becomes `active`. The same run keeps its original
   planned time and is handed to the scheduler due immediately.
5. **Given** an `active` or `paused` schedule, **When** the operator cancels it, **Then** it
   becomes `cancelled`, every pending or retrying run becomes `cancelled` with reason
   `USER_CANCELLED`, and those runs are withdrawn from the scheduler.
6. **Given** a schedule in a status where the action is not allowed (see FR-034), **When**
   the operator requests it, **Then** the answer is `INVALID_STATE_TRANSITION`, naming the
   current status and the requested action, and nothing changes.
7. **Given** two operators act on the same schedule at the same moment (for example one
   pauses and one cancels), **When** both requests are processed, **Then** the result is the
   same as if they had run one after the other. The second one either applies to the new
   status or is refused, and no update is lost.
8. **Given** an action on an unknown schedule id, **When** it is requested, **Then** the
   answer is `SCHEDULE_NOT_FOUND`.

---

### Edge Cases

- **Daylight saving time**: a recurring schedule in a timezone with daylight saving must get
  its first run at the correct local time. A local time skipped by a clock change does not
  fire that day. A local time repeated by a clock change fires once.
- **Recurring expression that fires only rarely** (for example once a year on 29 February):
  it is accepted, and its first run is the next real occurrence.
- **Recurring expression with no future occurrence**: refused with `INVALID_CRON_EXPRESSION`.
- **One-off time very close to now**: any time strictly after the moment of validation is
  accepted, even one second ahead. There is no minimum lead time.
- **Same key on both entry points**: a key first used on the create entry point and then
  pushed (or the other way round) refers to the same schedule. Because a push also carries a
  source, the two requests usually differ and the second is refused as a conflict.
- **Omitted optional field vs. explicit default**: for idempotency, a request that omits an
  optional field and one that sends that field's default value are treated as different
  requests (see Assumptions).
- **Replay of a request that is now invalid**: if the rules or the clock would now reject a
  request that was accepted earlier, a replay with the same key still returns the stored
  schedule.
- **Request body over the size limit**: refused with `PAYLOAD_TOO_LARGE`, as set up by the
  foundation.
- **Cancel while a run is executing** (possible once feature 003 exists): the executing run
  is left to finish. Only pending and retrying runs are cancelled.
- **Hand-off fails during resume**: the resume still succeeds, and the run stays `pending`
  in storage for later recovery, the same as on create.
- **Pause and resume before the planned time**: the schedule keeps the same single run at
  the same planned time. The run history shows no extra run and no cancellation.
- **Recurring schedule paused across several occurrences**: resuming produces one
  cancelled run (`PAUSED`) for the held occurrence and one new upcoming run. Occurrences
  that fell between them are not created, so a long pause never produces a backlog.
- **Withdrawal fails during pause**: the pause still succeeds. A delivery that arrives
  anyway is ignored because the schedule is not `active` (FR-030).
- **Pause, then cancel**: the held run is cancelled with reason `USER_CANCELLED` (FR-033).
- **Cancelled or completed schedule**: no action applies to it. The schedule and its runs
  remain readable.
- **Extremely large page number**: answered with an empty page and the correct total, not an
  error.

## Requirements *(mandatory)*

### Functional Requirements

**Creating schedules**

- **FR-001**: Callers MUST be able to create a schedule by giving a task type, a payload,
  and exactly one timing: either a one-off time or a recurring (cron) expression. Giving both
  or neither MUST be refused with `VALIDATION_ERROR`.
- **FR-002**: A one-off time MUST be an absolute point in time strictly later than the
  system's current time when the request is validated. Otherwise the request MUST be refused
  with `SCHEDULE_IN_PAST`.
- **FR-003**: A recurring expression MUST use the standard 5-field cron form (minute, hour,
  day of month, month, day of week). It is evaluated in a named timezone (IANA name). If no
  timezone is given, the system default timezone applies. An unparseable expression, or one
  with no future occurrence, MUST be refused with `INVALID_CRON_EXPRESSION`. An unknown
  timezone name MUST be refused with `VALIDATION_ERROR`.
- **FR-004**: Callers MAY override two execution settings per schedule:
  - maximum attempts: an integer from 1 to 10;
  - timeout: an integer from 1,000 to 300,000 milliseconds.
  When an override is omitted, the system default in effect at creation time (per task type
  for the timeout) MUST be stored on the schedule and shown in responses.
- **FR-005**: On success the system MUST, as one atomic change (all or nothing):
  - store the schedule with status `active`;
  - store exactly one first run with status `pending`. It is due at the one-off time, or at
    the first cron occurrence strictly after the current time in the schedule's timezone.
- **FR-006**: After the change in FR-005 is stored, the system MUST hand the first run to
  the scheduler with: the run's identity, attempt number 1, its due time, and the request's
  correlation id. If the hand-off fails, the request MUST still succeed. The run MUST stay
  `pending` in storage so it can be handed off again later, and the failure MUST be logged
  with the schedule and run ids.
- **FR-007**: The correlation id of the request that created a schedule MUST be stored on
  the schedule as its origin.
- **FR-008**: A successful create MUST answer "created" with the schedule summary (FR-025),
  including the next run time.

**Payload validation per task type**

- **FR-009**: The payload MUST be validated against the rules of its task type before
  anything is stored. All violations MUST be reported together in one `VALIDATION_ERROR`
  response, each with the path of the offending field. An unknown task type MUST be refused
  with `UNSUPPORTED_TASK_TYPE`. Payload fields not defined for the type MUST be refused.
- **FR-010**: **File read** (`FILE_READ`) payload:
  - `path`: required, a relative path inside the read area (FR-014);
  - `encoding`: optional, one of `utf8`, `utf16le`, `latin1`, `ascii`, default `utf8`;
  - `previewChars`: optional, an integer from 1 to 2,000, default 500.
- **FR-011**: **File import** (`FILE_IMPORT`) payload:
  - `files`: required, a list of 1 to the configured maximum (default 20) entries. Each
    entry gives exactly one of: a reference to an uploaded file, or a relative path inside
    the read area (FR-014). Duplicate entries MUST be refused.
  - `format`: optional, one of `csv`, `json`, `auto`, default `auto`;
  - `dataset`: optional, a label of 1 to 100 characters.
- **FR-012**: **Form fill** (`FORM_FILL`) payload:
  - `template.fields`: a non-empty list of field definitions. Each has a unique `key`, a
    `type` (`string`, `number`, `boolean`, `date`), a `required` flag and an optional
    `default`, which MUST match the field's type.
  - `template.output`: any JSON value. Every `{{key}}` placeholder in it MUST name a defined
    field.
  - `data`: an object. Every required field without a default MUST be present, and every
    supplied value MUST match its field's type. Keys not defined in the template MUST be
    refused.
- **FR-013**: **Email** (`EMAIL`) payload:
  - `to`: required, 1 to 50 valid email addresses;
  - `cc`, `bcc`: optional, each up to 50 valid email addresses;
  - `subject`: required, 1 to 200 characters;
  - `body`: required, at most 100 KB;
  - `isHtml`: optional, a boolean, default false.
- **FR-014**: Every file path in a payload MUST be relative, non-empty and free of control
  characters. Absolute paths, drive or device prefixes and any `..` segment MUST be refused
  with `VALIDATION_ERROR`. Whether the file or uploaded reference actually exists is NOT
  checked at creation. It is checked when the task runs.

**Idempotency**

- **FR-015**: The push entry point MUST require an idempotency key and a source name. The
  create entry point MUST accept an optional idempotency key. Pushed schedules MUST record
  their source. Schedules made through the create entry point have no source.
- **FR-016**: An idempotency key MUST be 1 to 128 characters long and use only letters,
  digits, `-`, `_`, `.` and `:`. A source name MUST be 1 to 64 characters long with the same
  character set. Otherwise the request MUST be refused with `VALIDATION_ERROR`.
- **FR-017**: Idempotency keys MUST be unique across the whole system, shared by both entry
  points. A key stays bound to its schedule for that schedule's lifetime, whatever its
  status.
- **FR-018**: For each keyed request the system MUST record a fingerprint of the request
  content: task type, payload, timing, timezone, overrides and source. The fingerprint MUST
  ignore the order of fields in JSON objects. It MUST NOT include the key itself.
- **FR-019**: A request whose key is already bound and whose fingerprint matches MUST be
  answered with the existing schedule in its current state, with a success status that
  differs from first creation and an explicit replay marker. It MUST create no schedule and
  no run, and MUST hand nothing to the scheduler.
- **FR-020**: A request whose key is already bound but whose fingerprint differs MUST be
  refused with `IDEMPOTENCY_KEY_CONFLICT`. The existing schedule MUST stay unchanged.
- **FR-021**: The key lookup MUST happen before time-dependent validation (FR-002, FR-003
  future occurrence). A replay MUST therefore succeed even when the original time has
  passed.
- **FR-022**: Concurrent requests with the same new key MUST result in exactly one schedule
  and one first run. Each other request MUST be answered as a replay or a conflict according
  to FR-019 and FR-020. None of them may fail with an unexpected error.
- **FR-023**: A first-time push MUST answer "accepted" (the work is queued, not done), with
  the schedule summary.

**Querying**

- **FR-024**: Callers MUST be able to list schedules page by page:
  - page number: 1 or more, default 1;
  - page size: 1 to 100, default 20;
  - each page includes the total number of matching schedules;
  - filters, combinable: status, task type, source, last-run status;
  - sort by creation time or next run time, ascending or descending, default newest
    created first. Schedules with no next run sort last when ordering by next run time.
- **FR-025**: The schedule summary used in lists and as the basis of other answers MUST
  contain:
  - id, task type, status;
  - timing (one-off time, or recurring expression with timezone);
  - source (if any), idempotency key (if any);
  - maximum attempts and timeout;
  - creation and last-update time;
  - next run time: while the schedule is `active`, the due time of its pending or retrying
    run; otherwise (including while `paused`) none;
  - last run: id, status, planned time and finish time of the most recent run other than
    the upcoming one, or none.
- **FR-026**: Callers MUST be able to get one schedule's detail: the summary plus the full
  payload and its 5 most recent runs (without attempts).
- **FR-027**: Callers MUST be able to list a schedule's runs page by page (same paging rules
  as FR-024), most recent planned time first. Each run MUST show:
  - id, planned time, status, attempt count;
  - result, last error, cancel reason;
  - its attempts: number, due time, start time, finish time, delay, outcome, error code,
    correlation id.
- **FR-028**: An unknown schedule id MUST be answered with `SCHEDULE_NOT_FOUND`. A malformed
  id, an unknown filter value or an out-of-range paging value MUST be answered with
  `VALIDATION_ERROR`.
- **FR-029**: Queries MUST reflect every change that was confirmed to its caller before the
  query was made (read-your-writes).

**Lifecycle commands**

- **FR-030**: Pause MUST be allowed only from `active`. It sets the schedule to `paused` and
  withdraws its pending and retrying runs from the scheduler on a best-effort basis. While
  the schedule is paused, no run of it may start. If a delivery still arrives because the
  withdrawal did not take effect, it MUST be a harmless no-op (enforced at execution time
  by feature 003).
- **FR-031**: Pause MUST NOT change the status, planned time or attempt count of the
  schedule's runs. A `pending` or `retrying` run stays as it is, held until resume or
  cancel. Pause creates no run and cancels no run.
- **FR-032**: Resume MUST be allowed only from `paused`. It sets the schedule to `active`.
  It then handles each held run as follows and hands it to the scheduler under the same
  failure rule as FR-006:
  - **Held time still in the future**: the same run is handed off again, due at its
    original time (for a `retrying` run, its planned retry time).
  - **One-off schedule, time has passed**: the same run keeps its original planned time and
    is handed off due immediately.
  - **Recurring schedule, time has passed**: the held run is cancelled with reason `PAUSED`.
    A new `pending` run is created at the first occurrence strictly after the moment of
    resuming and handed off. This cancel and create happen as one atomic change. A
    `retrying` run whose retry time passed is handed off due immediately instead.
  After resume, a recurring schedule MUST have exactly one upcoming run. Handing off the
  same run again MUST replace any earlier hand-off of that run and its due time. It MUST NOT
  be ignored as a duplicate.
- **FR-033**: Cancel MUST be allowed from `active` and `paused`. It sets the schedule to
  `cancelled`, cancels every pending or retrying run with reason `USER_CANCELLED`, and
  withdraws them from the scheduler on a best-effort basis. A run that is executing is not
  interrupted.
- **FR-034**: Any other action/status combination MUST be refused with
  `INVALID_STATE_TRANSITION`. The details name the current status and the requested
  action, and nothing changes. This covers: pause from `paused`, `cancelled` or `completed`;
  resume from `active`, `cancelled` or `completed`; cancel from `cancelled` or `completed`.
- **FR-035**: Each lifecycle command MUST answer with the updated schedule summary.
- **FR-036**: Concurrent commands and changes on the same schedule MUST NOT overwrite each
  other. Every state change MUST depend on the state it was decided from. A command that
  loses a race MUST be re-evaluated against the new state, or refused with
  `INVALID_STATE_TRANSITION`. It MUST never be applied blindly.

**Cross-cutting**

- **FR-037**: Every new error code (`UNSUPPORTED_TASK_TYPE`, `INVALID_CRON_EXPRESSION`,
  `SCHEDULE_IN_PAST`, `SCHEDULE_NOT_FOUND`, `INVALID_STATE_TRANSITION`,
  `IDEMPOTENCY_KEY_CONFLICT`) MUST use the foundation's error envelope and its central
  code-to-status mapping.
- **FR-038**: Creating, pushing, replaying, refusing for conflict, handing off a run,
  failing a hand-off, and each lifecycle command MUST each produce one structured log
  record. The record carries the correlation id and the schedule id, and the run id where
  there is one.
- **FR-039**: Every new entry point MUST be described in the API documentation with its
  request, response and error codes. The API collection and README MUST be updated.
- **FR-040**: All times MUST be accepted and returned as UTC timestamps. Recurring timing
  additionally carries its timezone name.

### Key Entities *(include if feature involves data)*

- **Schedule**: the definition of a task and when it should happen.
  - Holds: task type, validated payload, timing, status (`active`, `paused`, `cancelled`,
    `completed`), stored maximum attempts and timeout, optional idempotency key with its
    request fingerprint, optional source, origin correlation id, creation and update times.
  - Owns its runs. Status changes only through the lifecycle rules (FR-030 to FR-034).
    `completed` is reached only through execution (feature 003).
- **Timing**: either a one-off point in time, or a recurring expression with a timezone.
  Exactly one kind per schedule.
- **Task Payload**: the input of the task. Its shape and rules depend on the task type
  (`FILE_READ`, `FILE_IMPORT`, `FORM_FILL`, `EMAIL`).
- **Run**: one planned execution of a schedule at a planned time.
  - Holds: status (`pending`, `running`, `retrying`, `success`, `failed`, `cancelled`),
    attempt count, result, last error, cancel reason (`USER_CANCELLED`, `PAUSED`,
    `OVERLAP_SKIPPED`, `MISFIRE_SKIPPED`).
  - At most one run exists per schedule and planned time.
  - This feature only creates runs in `pending` and moves them to `cancelled`.
- **Attempt**: one try of a run, with due, start and finish times, delay, outcome, error
  code and correlation id. Attempts are only read in this feature. They are created by
  feature 003.
- **Idempotency Key**: a caller-chosen, system-wide unique identifier of one request's
  intent. It is bound to exactly one schedule, together with the request's fingerprint.
- **Source**: the name of the external system that pushed a schedule. It is used for
  filtering and traceability.
- **Scheduler Hand-off**: the notice given to the scheduler that a run (identity, attempt,
  due time, correlation id) is due. It can also be withdrawn. Delivery and execution are
  feature 003.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Pushing the same request 100 times, 20 of them at the same moment, results in
  exactly 1 schedule and 1 first run. All 99 repeats are answered as replays, and the
  scheduler receives the run exactly once.
- **SC-002**: For a catalogue of at least 10 invalid payloads per task type (40+ cases),
  100% are refused before anything is stored. Every response lists all violations of that
  request with their field paths.
- **SC-003**: For a test set of recurring expressions across at least three timezones,
  including one with daylight saving, 100% of first runs are due at the correct next
  occurrence.
- **SC-004**: All 12 action/status combinations (3 actions × 4 statuses) behave as
  specified. 100% of forbidden combinations leave the schedule and its runs unchanged.
- **SC-005**: With 10,000 stored schedules, an operator receives any filtered and sorted
  page of up to 100 schedules in under 1 second.
- **SC-006**: A schedule confirmed as created, or a lifecycle change confirmed to the
  caller, is visible in the list and detail views on the very next query, in 100% of cases.
- **SC-007**: When the scheduler hand-off is unavailable, 100% of create, push and resume
  requests still succeed, and every affected run can be found as `pending` in storage. Zero
  runs are lost.
- **SC-008**: An integrator new to the system can push a first valid task and recognise a
  replay using only the API documentation, in under 15 minutes.

## Assumptions

### Taken from `docs/requirements.md` (reference notes, §4 working assumptions)

Each item below is adopted from the reference notes and is not decided by the user's
request. `/speckit-clarify` can confirm or change them.

| # | Assumption | Source in `docs/requirements.md` |
|---|---|---|
| A1 | Exactly one of a one-off time or a cron expression. The one-off time must be in the future. Cron is 5-field with an IANA timezone, default `Asia/Ho_Chi_Minh`. | §4 "One-off vs recurring" |
| A2 | A **schedule** is the definition, each execution is a **run**, each run may have several **attempts**. | §4 "Schedule vs run" |
| A3 | Schedule statuses are `active`, `paused`, `cancelled`, `completed`. Run statuses are `pending`, `running`, `retrying`, `success`, `failed`, `cancelled`. The brief's five statuses are run statuses. | §4 "Status sets", §2 |
| A4 | Push requires a key and a source and answers "accepted". Create takes an optional key. | §4 "Push vs create" |
| A5 | Same key + same content → existing schedule returned. Same key + different content → conflict. One run per schedule and planned time. | §4 "Idempotency" |
| A6 | Pause and resume are added to the brief's endpoint list. | §4 "Pause / resume" |
| A7 | Cancel is allowed for `active`/`paused`. Pending runs are cancelled, a running run finishes. Cancelling a finished schedule is a conflict. | §4 "Cancel scope" |
| A8 | Maximum attempts and timeout have system defaults and can be overridden per schedule. | §4 "Retry", "Timeout" |
| A9 | File paths are relative to the configured read area. Traversal is refused. File import accepts uploaded-file references or relative paths, in CSV or JSON. | §4 "File access", "File import input" |
| A10 | Form fill uses an inline JSON template: field definitions plus an output shape with `{{key}}` placeholders. | §4 "Form template" |
| A11 | All times are stored and transported in UTC. | §4 "Time" |
| A12 | The brief's minimum endpoints (create, push, list, detail, cancel) are in this feature, plus a run list per schedule (FR08 "task detail" covers runs). | §2 FR01, FR02, FR08, FR09, FR10 |

### Other assumptions (reasonable defaults chosen for this spec)

- **Scope boundaries**: these are out of scope:
  - executing runs, retries, timeouts, misfire and overlap policies, stalled-run recovery
    and re-submitting `pending` runs after a failed hand-off (all feature 003);
  - the file upload entry point and the task executors (feature 004);
  - dashboard screens (feature 005).
  Until feature 003 exists, runs created here stay `pending`.
- **Scheduler in this feature**: only the producer side of the scheduler (hand off,
  withdraw) is used. Tests verify hand-offs at that boundary. The plan decides
  what the running API uses until real engines arrive. Because storage is the source of
  truth, runs created before feature 003 will be picked up by its re-submission on startup.
- **Payload numbers** (100 KB email body, 50 recipients, 200-character subject, 2,000
  preview characters, maximum of 20 import files, attempts 1–10, timeout 1,000–300,000 ms)
  come from the reference API notes (`docs/api-contract.md` §3–4). The 1–128 character key
  length, 1–64 character source length and 1–100 character dataset label were chosen here.
- **Form-fill data is validated at creation**: the constitution requires payloads to be
  validated before they are stored. Required fields and value types in `data` are therefore
  checked on create and push. The run-level codes `TEMPLATE_FIELD_MISSING` and
  `TEMPLATE_FIELD_INVALID` stay as a safety check in feature 004.
- **Existence is checked late**: file paths and upload references are checked for shape
  only at creation. Whether the target exists is checked at execution, because files can
  appear or disappear between creation and run time.
- **Stored defaults**: an omitted override is resolved to the default when the schedule is
  created, and stored. A later change to the defaults does not affect existing schedules.
- **Strict fingerprint**: the fingerprint compares the request as submitted, ignoring only
  object field order. Sending a default value explicitly counts as different from omitting
  it. This is simple to explain and predictable for integrators.
- **No editing or deleting**: schedules cannot be edited or deleted in this feature. To
  change a task, cancel it and create a new one.
- **Reference doc update for pause/resume**: the pause and resume step in
  `docs/architecture.md` §7 ("Cancel / pause / resume") says pause cancels pending runs. The
  plan MUST update it to the clarified behaviour (FR-030 to FR-032). The cancel reason
  `PAUSED` is kept, but now only marks a recurring occurrence that was missed during a
  pause.
- **Repeated actions are refused**: pausing a paused schedule (and similar repeats) is a
  conflict, not a silent success, as in the reference notes.
- **Paging past the end** returns an empty page with the correct total.
- **Authentication**: none, as in the foundation. The API is for internal use.
- **Dependencies**: this feature relies on the foundation (001) for the error envelope,
  correlation ids, structured logging, configuration validation, database migrations, and
  the clock and id-generation ports.
