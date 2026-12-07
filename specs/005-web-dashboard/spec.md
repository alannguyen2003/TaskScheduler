# Feature Specification: Web Dashboard

**Feature Branch**: `005-web-dashboard`

**Created**: 2026-12-06

**Status**: Implemented

**Input**: User description: "Build the web dashboard: schedules list with filters, schedule detail with runs and attempts and lifecycle actions, a create form that adapts to task type and timing (one-off or cron with preview), and a push simulator demonstrating idempotency. Use docs/requirements.md as background; it is reference material, not a spec. List any assumption you take from it explicitly."

## Overview

Features 002–004 built a complete scheduled-task system that can only be used through its
HTTP interface. Callers can create and push schedules, list and inspect them, pause, resume
and cancel them, and the system runs four task types on time with retries. The web app shown
by 001 only says whether the system is ready.

This feature turns the web app into an operator dashboard with four screens:

- **Schedules list**: every schedule, page by page, with filters, sorting, status badges,
  the last run's outcome and the next run time.
- **Schedule detail**: one schedule's definition, its runs and each run's attempts (when
  each attempt was due, when it started, how late it was, how it ended and why), the result
  of successful runs, and the Pause, Resume and Cancel actions.
- **Create schedule**: a form that changes with the chosen task type and timing. For a
  recurring schedule it shows, before saving, what the repeat rule means in plain words and
  when it will fire next.
- **Push simulator**: sends the same external push several times with one idempotency key
  and shows that exactly one schedule was created and every other request was answered as a
  replay. It can also show the conflict answer when the key is reused for a different
  request.

The dashboard adds no new business rules. Every rule (what is valid, which action is allowed
in which state, what counts as the same push) is decided by the system behind it. The
dashboard checks input early so the operator gets fast feedback, but the system's answer is
final.

Who benefits:

- **Operators** can create, find, follow and control schedules without writing requests by
  hand, and can see at a glance why a run failed or was late.
- **Reviewers and evaluators** can watch the system's main guarantees happen: on-time
  execution with recorded lateness, retries visible per attempt, valid and invalid lifecycle
  actions, and idempotent push.
- **Integrators** can try a push request and see exactly how the system answers a repeat
  or a conflicting reuse of a key before they build it into their own system.

## Clarifications

### Session 2026-12-06

- Q: Should the recurring-schedule preview (plain-words description and next 5 fire times)
  be computed by the system through a new read-only preview entry point, or by the browser
  on its own? → A: By the system. A new read-only preview entry point uses the same
  calculation the system uses when it creates a schedule. The form asks it as the rule is
  typed, after typing pauses. This is an HTTP contract change that the plan MUST record with
  its reason. The plain-words description therefore has one source. The detail screen shows
  it for recurring schedules. List rows show the rule and its timezone without the
  description.
- Q: On the detail screen, how should an email schedule's body be shown when it is marked as
  HTML? → A: As its source, in plain text in a scrollable code block. It is never displayed
  as a live page. The same rule covers all content that comes from a schedule (input,
  results, error messages) (FR-009).
- Q: Should the schedules list refresh itself while any listed schedule has a run in
  progress, or only on reload or return? → A: It refreshes itself often enough that a change shows within 5 seconds
  (about every 3 seconds) while a row on the current page has work in progress and the tab is
  visible. Otherwise it
  stays still. A manual Refresh control is always available. "Work in progress" is defined
  once in FR-008 and used by the list and the detail screen alike. A future pending run (for
  example the next cron occurrence) does not count, so idle schedules never cause polling.
- Q: How should the operator enter a form-fill task's template and data in the create form?
  → A: The field definitions are editable rows (key, type, required, default). The data
  inputs are generated from those rows, one per field, with an input matching its type. The
  output shape is JSON text with syntax checking. All three are prefilled with a working
  example.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Find and monitor schedules (Priority: P1)

An operator opens the dashboard and sees the schedules, newest first, one page at a time.
Each row shows the task type, status, timing (a one-off time or the repeat rule and its
timezone), the source if it was pushed, the outcome of the last run and the next run time.
They narrow the list by status, task type, last-run status and source, change the sort
order, and move between pages. The filters, sort and page stay in the address, so reloading
the page, going back or sharing the link shows the same view. While a listed schedule has
work in progress, the list updates by itself. A Refresh control reloads it on demand.

**Why this priority**: the list is the entry point to everything else and the first proof
that the system holds and runs schedules. It is also useful on its own: schedules created
through the API or pushed by other systems become visible without any other screen.

**Independent Test**: load a known set of schedules through the API across types, statuses
and sources, with runs in different states. Open the list. Every filter, sort order and page
shows exactly the expected rows and total. Reloading the page or opening the copied address
in a new tab gives the same view.

**Acceptance Scenarios**:

1. **Given** 45 schedules exist, **When** the operator opens the list, **Then** the first
   20 are shown newest first, with a total of 45 and controls to reach pages 2 and 3.
2. **Given** schedules of several types and statuses, **When** the operator filters by type
   "Email" and status "paused", **Then** only paused email schedules are listed and the total
   matches.
3. **Given** schedules pushed by `erp` and `crm` and some created directly, **When** the
   operator filters by source `erp`, **Then** only the schedules pushed by `erp` are listed.
4. **Given** schedules whose last run failed, **When** the operator filters by last-run
   status "failed", **Then** only those schedules are listed, each showing a "failed" last-run
   badge.
5. **Given** the operator sorts by next run time ascending, **When** the list loads, **Then**
   the soonest next run comes first and schedules with no next run come last.
6. **Given** the operator is on page 3 with filters applied, **When** they change a filter,
   **Then** the list goes back to page 1 of the new result.
7. **Given** filters, sort and page are applied, **When** the operator reloads or opens the
   same address elsewhere, **Then** the same filters, sort, page and rows are shown.
8. **Given** no schedule matches the filters, **When** the list loads, **Then** an empty
   state says that nothing matches and offers to clear the filters. **Given** no schedule
   exists at all, **Then** the empty state offers to create one.
9. **Given** the operator clicks a row, **When** the detail screen opens, **Then** it shows
   that schedule.
10. **Given** a row whose next run time is reached while the list is visible, **When** that
    run starts and finishes, **Then** the row's last-run badge and next run time update
    within 5 seconds each, without a manual reload. **Given** every row on the page is idle
    (no last run running and no next run time reached), **Then** the list does not keep
    asking the system for updates. The Refresh control reloads the page on demand.

---

### User Story 2 - Inspect a schedule, its runs and attempts, and control it (Priority: P1)

An operator opens one schedule and sees its full definition: type, status, timing, input,
source and idempotency key if any, attempt and timeout overrides, creation time and next run
time. Below it are the schedule's runs, newest first, page by page. Each run shows its
planned time, status, number of attempts, last error and, if cancelled, the reason. Expanding
a run shows each attempt: when it was due, when it started and finished, how late it started,
how it ended, its error code and its correlation id. A successful run's result is shown in a
readable form for its task type.

From the same screen the operator pauses, resumes or cancels the schedule. Only the actions
the current status allows are offered. Cancel asks for confirmation because it is final.
While any shown run is work in progress (running, or due and waiting to start), the screen
updates by itself.

**Why this priority**: this is where an operator learns what happened and why, and where
the brief's cancel and pause requirements are exercised. Together with the list it is the
minimum useful dashboard.

**Independent Test**: create through the API one schedule per task type, one that retries
and then fails, and one recurring schedule with several runs. Open each detail screen and
compare every shown field, run, attempt and result with the API's answer. Then pause, resume
and cancel schedules from the screen and check the status, the offered actions and the runs
after each action.

**Acceptance Scenarios**:

1. **Given** a recurring email schedule, **When** the operator opens it, **Then** they see
   its type, status, repeat rule with its timezone, recipients, subject and body, overrides,
   creation time and next run time.
2. **Given** a run that failed once and then succeeded, **When** the operator expands it,
   **Then** two attempts are listed in order. Each shows due, start and finish times, lateness
   in milliseconds, outcome and correlation id. The first shows its error code.
3. **Given** a successful run of each task type, **When** the operator views its result,
   **Then** it is shown in a readable layout for that type:
   - file read: path, size, content type, line count, fingerprint and preview;
   - file import: totals, then each file with its outcome, row count or error;
   - form fill: the filled output;
   - email: message identifier, accepted and rejected recipients.
4. **Given** a cancelled run, **When** the operator views it, **Then** its cancel reason is
   shown in plain words (for example "skipped because the previous run was still running").
5. **Given** an `active` schedule, **When** the operator opens it, **Then** Pause and Cancel
   are offered and Resume is not. **Given** a `paused` schedule, **Then** Resume and Cancel are
   offered and Pause is not. **Given** a `cancelled` or `completed` schedule, **Then** no
   action is offered.
6. **Given** an `active` schedule, **When** the operator pauses it, **Then** the status
   becomes `paused`, the next run time shows none, and the offered actions change, without a
   manual reload.
7. **Given** an `active` or `paused` schedule, **When** the operator chooses Cancel, **Then**
   they are asked to confirm. If they confirm, the schedule becomes `cancelled` and its
   pending runs show as cancelled by the user. If they decline, nothing changes.
8. **Given** the schedule was cancelled elsewhere after the screen loaded, **When** the
   operator chooses Pause, **Then** the system's refusal is shown in plain words and the
   screen refreshes to the current state.
9. **Given** a run is running, or pending or retrying with its due time reached, and the
   screen is visible, **When** the run changes status, **Then** the screen shows the new
   status within 5 seconds without a manual reload. **Given** the only open run waits for a
   future time, no shown run is in progress, or the browser tab is hidden, **Then** the
   screen does not keep asking the system for updates.
10. **Given** an address for a schedule that does not exist, **When** it is opened, **Then**
    a "schedule not found" message is shown with a way back to the list.
11. **Given** the operator returns to the list after an action, **When** the list shows,
    **Then** that schedule's row reflects the action.

---

### User Story 3 - Create a schedule with a form that adapts (Priority: P2)

An operator creates a schedule from the dashboard. They first pick the task type. The form
then shows only that type's fields: a file path for file read; files to upload or paths for
file import; a template and data for form fill; recipients, subject and body for email. They
then choose the timing:

- **Once**: a date and time picked in their own timezone, which must be in the future.
- **Recurring**: a repeat rule and a timezone. As they type the rule, the form shows what it
  means in plain words and the next 5 times it will fire, or explains why the rule is
  invalid.

Optional advanced settings override the number of attempts and the timeout. The form points
out mistakes next to the field concerned before anything is sent. If the system still
refuses the request, its reasons are shown next to the matching fields. On success the
operator lands on the new schedule's detail screen.

**Why this priority**: operators can already create schedules through the API, so the
dashboard is useful without this screen. But it is the screen that makes the product usable
without hand-written requests, and the main showcase of per-type validation and timing.

**Independent Test**: from the form, create one one-off and one recurring schedule of each
task type, including a file import with uploaded files. Each lands on a detail screen that
matches what was entered, and the first run time of each recurring schedule equals the first
time the preview showed. Then submit invalid input for each type and timing; each problem is
pointed out next to its field, and nothing is created.

**Acceptance Scenarios**:

1. **Given** the create form is open, **When** the operator picks a task type, **Then** only
   that type's fields are shown. **When** they switch to another type, **Then** the fields
   change to the new type's fields.
2. **Given** an email form, **When** the operator enters an invalid recipient, leaves the
   subject empty and tries to submit, **Then** both problems are shown next to their fields
   and nothing is sent.
3. **Given** "Once" timing, **When** the operator picks a time in the past, **Then** the form
   says the time must be in the future and blocks submission.
4. **Given** "Recurring" timing with the rule "0 8 * * 1-5" and timezone Asia/Ho_Chi_Minh,
   **When** the rule is entered, **Then** the form shows a plain-words description (for
   example "At 08:00, Monday through Friday") and the next 5 fire times, displayed in the
   operator's timezone with the schedule's timezone noted.
5. **Given** "Recurring" timing, **When** the operator enters a rule that cannot be read,
   **Then** the preview is replaced by a message saying the rule is invalid, and submission
   is blocked.
6. **Given** a file-import form, **When** the operator selects two CSV files, **Then** they
   are uploaded, listed with name and size, and included in the task. **When** an upload is
   refused (too large, wrong type, too many files), **Then** the reason is shown and no file
   from that selection is added.
7. **Given** a form-fill form, **When** the operator enters a template whose output refers
   to a field that is not defined, **Then** the problem is shown before submission.
   **When** they add a required `number` field named "amount", **Then** a number input
   labelled "amount" appears in the data section, and leaving it empty is shown as a
   problem.
8. **Given** a valid form, **When** the operator submits, **Then** the schedule is created,
   they land on its detail screen, and a confirmation is shown.
9. **Given** a valid form, **When** the operator submits twice quickly or the request is
   repeated after a network failure, **Then** only one schedule is created.
10. **Given** the system refuses the request (for example the time passed between checking
    and sending), **When** its answer arrives, **Then** each reason is shown next to the
    matching field, or at the top of the form if no field matches, and what the operator
    entered is kept.

---

### User Story 4 - Demonstrate idempotent push (Priority: P3)

An evaluator or integrator opens the push simulator. It is prefilled with a valid push
request: a freshly generated idempotency key, a source name, a task type with sample input,
and a one-off time a few minutes ahead. They choose how many times to send it (for example
5) and whether to send the requests one after another or all at once, then send. A results
table lists every request with its answer: created or replayed, the schedule it refers to,
the correlation id, and any error. A summary states how many requests were sent, how many
created a schedule, how many were replays, and how many distinct schedules were returned,
which should be exactly one. They can then change the input while keeping the key and send
again, to see the conflict answer. A new key starts a fresh demonstration.

**Why this priority**: it demonstrates the brief's idempotency requirement visually, but the
guarantee itself is already provided and tested in the system. The dashboard is complete for
daily use without it.

**Independent Test**: with a fresh key, send the prefilled request 10 times one after
another and then 10 times all at once with another fresh key. Each time the table shows 1
created and 9 replays, all pointing to the same schedule, and the system holds exactly one
schedule for that key. Change the subject, keep the key and send once: the table shows a
conflict and no schedule is added.

**Acceptance Scenarios**:

1. **Given** the simulator opens, **When** it loads, **Then** it is prefilled with a valid
   request, a freshly generated key and a send count of 5.
2. **Given** a fresh key and a count of 5, one after another, **When** the operator sends,
   **Then** request 1 shows "created" and requests 2–5 show "replayed". All 5 point to the
   same schedule, and the summary reads 5 sent, 1 created, 4 replayed, 1 distinct schedule.
3. **Given** a fresh key and a count of 5, all at once, **When** the operator sends, **Then**
   exactly one request shows "created", the other four show "replayed", and all point to the
   same schedule, whatever order the answers arrive in.
4. **Given** a key already used, **When** the operator changes the input and sends with the
   same key, **Then** every request shows a conflict with the system's error code, and no new
   schedule appears.
5. **Given** a key already used and the original request's time has since passed, **When**
   the operator sends the original request again, **Then** it is answered as a replay, not
   refused as being in the past.
6. **Given** an invalid request (for example a missing source), **When** the operator tries
   to send, **Then** the problem is shown next to its field and nothing is sent.
7. **Given** results are shown, **When** the operator follows the schedule link, **Then** the
   schedule's detail screen opens and shows the source and idempotency key used.
8. **Given** the operator generates a new key, **When** they send again, **Then** a second
   schedule is created and the results table starts over.

---

### Edge Cases

- **System unreachable or not ready**: every screen shows a clear "cannot reach the system"
  message with a retry option. The readiness indicator from feature 001 stays visible. No
  screen shows partial data as if it were complete.
- **Unexpected system error**: the message is shown in plain words with the reference
  (correlation) id from the answer, so the operator can find the matching log entries.
- **Unknown or invalid values in the address** (for example `?status=bogus` or page 0): the
  list ignores the invalid values, shows the default view and does not show an error page.
- **Page beyond the last one** (for example after filtering): the list shows the last page
  that exists, or the empty state.
- **Action races**: two operators act on the same schedule at once, or the schedule finished
  while the screen was open. The losing action shows the system's refusal in plain words and
  the screen refreshes. No action is retried automatically.
- **Double-clicking an action button**: the action is sent once. The button is disabled
  while the request is in flight.
- **Times near midnight or across a daylight-saving change**: the preview and every displayed
  time follow the schedule's timezone rules and are shown in the operator's timezone,
  labelled so that a date shift is not mistaken for an error.
- **Repeat rule that fires rarely** (for example 29 February): the preview shows the next 5
  times however far ahead they are.
- **Repeat rule that never fires** (for example 31 February): the form says the rule never
  fires and blocks submission.
- **Preview requested while the operator is still typing**: only the latest rule and
  timezone are previewed. An answer for an older rule is never shown (FR-034a).
- **Operator's timezone differs from the schedule's timezone**: both are named next to the
  preview and on the detail screen, so "08:00 Vietnam time" is not read as 08:00 local.
- **Large results or input** (a 2,000-character preview, a 100 KB email body, a long import
  report): they are shown in a scrollable, collapsible area that does not push the rest of
  the screen out of reach.
- **Upload partly done when the operator leaves the form or changes type**: uploaded files
  that are not used by a created schedule are simply not referenced. Nothing is created.
- **Pushed content containing markup or scripts** (for example an HTML email body with a
  script, or a file preview containing HTML): it is shown as text. Nothing in it runs or
  loads anything in the dashboard (FR-009).
- **Form-fill field retyped or renamed after data was entered**: the data input follows the
  row. A value that no longer fits the new type is cleared, never silently converted.
- **Leaving a form with unsaved input**: the operator is warned before input is discarded.
- **Push simulator with a large count**: the count is limited to 1–20, so a demo cannot flood
  the system.
- **Push simulator answers that are neither "created" nor "replayed"** (validation error,
  conflict, system error): each is shown as its own row with its error code. They are counted
  separately in the summary and never counted as created.
- **Runs list beyond its first page while updates are on**: refreshing in place keeps the
  operator's current page and expanded runs.

## Requirements *(mandatory)*

### Functional Requirements

#### General

- **FR-001**: The dashboard MUST provide four screens: schedules list, schedule detail,
  create schedule and push simulator. A navigation bar MUST be on every screen. The schedules
  list MUST be the start screen.
- **FR-002**: The dashboard MUST NOT decide business rules on its own. Validity, allowed
  actions and idempotency outcomes MUST follow the system's answer. Early checks in forms
  MUST use the same rules as the system, so that input the form accepts is not refused for a
  reason the form could have known.
- **FR-003**: Every time MUST be displayed in the operator's browser timezone, with the
  timezone made clear. Every time sent to the system MUST be sent as an absolute moment in
  UTC. A recurring schedule's own timezone MUST be shown wherever its timing is shown.
- **FR-004**: When the system answers with an error, the dashboard MUST show:
  - a plain-words message;
  - the system's error code;
  - the correlation id of the request.
  It MUST NOT show stack traces or raw responses. Field-level problems MUST be shown next
  to the matching field when one exists.
- **FR-005**: When the system cannot be reached, each screen MUST say so and offer a retry,
  and MUST NOT show stale data as if it were current.
- **FR-006**: Statuses MUST be shown as badges with distinct colours and text labels:
  - schedules: active, paused, cancelled, completed;
  - runs: pending, running, retrying, success, failed, cancelled;
  - attempts: running, success, failed, timeout, stalled.
  Meaning MUST NOT rely on colour alone.
- **FR-007**: Every action button MUST be disabled while its request is in flight, so that
  one click sends one request.
- **FR-008**: The dashboard MUST only ask the system for data a screen needs:
  - no repeated requests while nothing on screen can change;
  - automatic updates only on the schedules list (FR-016) and the detail screen (FR-027),
    only while the screen shows **work in progress**, and only while the browser tab is
    visible. Work in progress means a run that is `running`, or a run that is `pending` or
    `retrying` whose due time has been reached. On the list, where pending and retrying runs
    are not shown, it means a row whose last run is `running` or whose next run time has
    been reached. A run waiting for a future time is not work in progress;
  - after an action, only the affected schedule and the schedule list are refreshed.
- **FR-009**: Content that comes from a schedule MUST be shown as plain text and never
  interpreted as markup or displayed as a live page. This covers its input, run results and
  error messages, whether it was created in the dashboard or pushed by another system. An
  email body marked as HTML MUST be shown as its source in a scrollable code block, labelled
  as HTML.

#### Schedules list

- **FR-010**: The list MUST show schedules page by page, 20 per page by default, with
  page sizes of 10, 20, 50 and 100, the total count, and controls to move between pages.
- **FR-011**: Each row MUST show:
  - task type;
  - schedule status;
  - timing: the one-off time, or the repeat rule and its timezone;
  - source, if pushed;
  - last run: status and time, or "no run yet";
  - next run time, or none;
  - creation time.
- **FR-012**: The list MUST offer combinable filters for schedule status, task type,
  last-run status and source, and a sort by creation time or next run time, ascending or
  descending. The default is newest created first.
- **FR-013**: Filters, sort, page and page size MUST be kept in the screen's address.
  Reloading, going back and forward, or opening the address elsewhere MUST restore the same
  view. Changing a filter or the sort MUST return to page 1. Invalid values in the address
  MUST fall back to the defaults without an error page.
- **FR-014**: The list MUST distinguish an empty result caused by filters (offer to clear
  them) from an empty system (offer to create a schedule).
- **FR-015**: Selecting a row MUST open that schedule's detail screen. The list view MUST be
  restored when coming back.
- **FR-016**: While a row on the current page has work in progress (FR-008) and the tab is
  visible, the list MUST refresh itself often enough that a change appears within 5 seconds.
  It MUST start when a shown next run time is reached, stop when no row has work in progress
  or the tab is hidden, and keep the current filters, sort and page. A manual Refresh
  control MUST always be available.

#### Schedule detail

- **FR-020**: The detail screen MUST show the schedule's:
  - id, task type, status, timing (with the schedule's timezone and, for a recurring
    schedule, the rule's plain-words description from the same source as the create form's
    preview, FR-034);
  - input, laid out for its task type;
  - source and idempotency key, when present;
  - attempt and timeout overrides, or the default when none;
  - creation time and next run time.
- **FR-021**: The detail screen MUST list the schedule's runs, newest planned time first,
  page by page. Each run MUST show its planned time, status, attempt count, last error (code
  and message) and cancel reason. Cancel reasons MUST be shown in plain words:
  - cancelled by the user;
  - held by a pause and then replaced;
  - skipped because the previous run was still running;
  - skipped because the system was down at the planned time.
- **FR-022**: Each run MUST be expandable to list its attempts in order. Each attempt MUST
  show:
  - attempt number;
  - due, start and finish times;
  - lateness in milliseconds;
  - outcome;
  - error code, when there is one;
  - correlation id, copyable.
- **FR-023**: A successful run's result MUST be shown in a layout for its task type, as
  listed in User Story 2, scenario 3. The raw result MUST also be viewable. Long content MUST
  be collapsible and scrollable.
- **FR-024**: The detail screen MUST offer Pause only for `active` schedules, Resume only for
  `paused` schedules, and Cancel only for `active` or `paused` schedules. `cancelled` and
  `completed` schedules MUST show no action.
- **FR-025**: Cancel MUST ask for confirmation, stating that it is final and that pending
  runs will be cancelled. Pause and Resume MUST NOT ask for confirmation.
- **FR-026**: After an action succeeds, the screen MUST show the schedule's new status, next
  run time, runs and offered actions without a manual reload. After an action is refused,
  the refusal MUST be shown in plain words (for example "This schedule is already
  cancelled") and the screen MUST refresh to the current state.
- **FR-027**: While at least one shown run is work in progress (FR-008) and the browser tab
  is visible, the detail screen MUST refresh itself often enough that a status change
  appears within 5 seconds. It MUST start when a shown run's due time is reached, stop when
  no shown run is work in progress or the tab is hidden, and resume when the tab becomes
  visible again. A refresh MUST keep the
  current runs page and the runs the operator expanded.
- **FR-028**: An unknown schedule id MUST show a "schedule not found" message with a link
  back to the list.

#### Create schedule

- **FR-030**: The form MUST start with a task type choice (file read, file import, form
  fill, email) and MUST show only the chosen type's fields. Switching type MUST replace the
  type-specific fields and keep the timing and advanced settings.
- **FR-031**: The type-specific fields MUST be:
  - **File read**: relative path (required), text encoding (default UTF-8), preview length
    (1–2,000, default 500).
  - **File import**: files to include, added by uploading from the operator's computer
    and/or by entering relative paths, 1 to 20 in total; format (auto, CSV, JSON; default
    auto); optional dataset label.
  - **Form fill**:
    - the template's field definitions as editable rows (key, type, required, optional
      default), which can be added, removed and reordered;
    - the data to fill in, with one input per defined field, generated from the rows:
      - text input for `string`;
      - number input for `number`;
      - checkbox for `boolean`;
      - date (or date and time) picker for `date`;
    - the template's output shape as JSON text with syntax checking.
    Adding, removing, renaming or retyping a row MUST update the data inputs to match. A
    retyped field's value is cleared if it no longer fits. An optional field left empty is
    left out of the data, so its default applies. The form opens prefilled with a working
    example.
  - **Email**: recipients (1–50), optional copy and blind-copy recipients, subject (1–200
    characters), body (up to 100 KB), and whether the body is HTML.
- **FR-032**: Uploads for file import MUST happen when files are selected, before the
  schedule is submitted. Each uploaded file MUST be listed with its name and size and be
  removable from the task. A refused upload MUST show the reason (size, type or count limit)
  and add none of the files from that selection.
- **FR-033**: The timing choice MUST be either **Once** or **Recurring**:
  - **Once**: a date and time picked in the operator's timezone. It MUST be in the future.
  - **Recurring**: a 5-field repeat rule and a timezone chosen from a list of named zones,
    defaulting to Asia/Ho_Chi_Minh.
- **FR-034**: For a recurring timing, the form MUST show, as the rule is typed:
  - a plain-words description of the rule;
  - the next 5 fire times, displayed in the operator's timezone, with the schedule's
    timezone named.
  An unreadable rule, or one that never fires, MUST replace the preview with an explanation
  and block submission. The first previewed time MUST equal the next run time the system
  assigns when the schedule is created at that moment.
- **FR-034a**: The preview MUST be obtained from the system, which computes it with the
  same calculation it uses when creating a schedule. The form MUST ask for it only after the
  operator pauses typing, and MUST ignore an answer for a rule or timezone that has since
  changed. While the preview loads, the form MUST say so. If the preview cannot be obtained
  because the system is unreachable, the form MUST say the preview is unavailable and still
  allow submission, as the system checks the rule on create.
- **FR-035**: The form MUST offer optional advanced settings, collapsed by default: maximum
  attempts (1–10) and timeout (1,000–300,000 ms). Left empty, the system defaults apply.
- **FR-036**: The form MUST check all fields before sending and show every problem at once,
  each next to its field. Submission MUST be blocked while any problem remains.
- **FR-037**: If the system refuses the request, each reason MUST be shown next to its field,
  or at the top of the form when no field matches. The operator's input MUST be kept.
- **FR-038**: One filled-in form MUST create at most one schedule, even if it is submitted
  twice or resent after a network failure. Starting a new form MUST allow a new schedule.
- **FR-039**: On success the operator MUST land on the new schedule's detail screen with a
  confirmation message.
- **FR-040**: Leaving the form with unsaved input MUST ask for confirmation.

#### Push simulator

- **FR-050**: The simulator MUST let the operator build a push request with an idempotency
  key, a source name, a task type with its input, and a timing, using the same fields and
  checks as the create form, plus key and source.
- **FR-051**: The simulator MUST open prefilled with a valid request:
  - a freshly generated key;
  - a sample source name;
  - a sample email task;
  - a one-off time 10 minutes ahead.
  A control MUST generate a new key on demand.
- **FR-052**: The operator MUST be able to choose a send count from 1 to 20 (default 5) and a
  send mode:
  - **one after another**: each request waits for the previous answer;
  - **all at once**: every request is sent without waiting.
- **FR-053**: A results table MUST list every request in sending order. Each row MUST show:
  - its number;
  - its outcome: created, replayed, conflict or error;
  - the system's status code;
  - the schedule it refers to, as a link to the detail screen;
  - its correlation id;
  - the error code, when there is one.
- **FR-054**: A summary MUST show how many requests were sent, created, replayed, in conflict
  and in error, and how many distinct schedules were returned. It MUST state clearly whether
  the idempotency guarantee held: at most one created and one distinct schedule for the key.
- **FR-055**: The operator MUST be able to change the input while keeping the key and send
  again, to show the conflict answer. A new send MUST replace the previous results.
- **FR-056**: The outcome of each request MUST be decided only from the system's answer,
  never assumed by the simulator.

### Key Entities *(include if feature involves data)*

The dashboard stores no data of its own. It shows and submits the entities the system
already defines:

- **Schedule**: the definition of a task: type, input, timing, overrides, status, optional
  source and idempotency key, next run time and last run summary.
- **Run**: one planned execution of a schedule: planned time, status, attempt count, result,
  last error and cancel reason.
- **Attempt**: one try at a run: number, due, start and finish times, lateness, outcome,
  error code and correlation id.
- **Uploaded file reference**: a handle returned by the system for a file uploaded for an
  import task, with the original name and size.
- **Push simulation** (screen state only, not stored): the request sent, the send count and
  mode, and the list of answers with their outcomes.
- **Cron preview** (computed by the system on request, not stored): for a repeat rule and
  timezone, either the plain-words description and the next 5 fire times, or the reason the
  rule is invalid or never fires.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An operator who has not used the dashboard before can create a valid one-off
  email schedule in under 2 minutes and a recurring file-read schedule in under 3 minutes.
- **SC-002**: Starting from the list with 100 or more schedules, an operator can narrow it to
  "failed email schedules from source erp" in at most 4 interactions, and the view survives a
  reload unchanged.
- **SC-003**: For 100% of the schedules in the test set, every field, run, attempt and
  result shown on the detail screen matches the system's own record.
- **SC-004**: While work is in progress (FR-008) and the detail screen or the list is
  visible, status changes appear on that screen within 5 seconds in at least 95% of
  observations, with no manual reload.
- **SC-005**: With a detail screen or the list left open for 60 seconds, the dashboard makes
  no further requests when either:
  - no work in progress is shown and no shown due time falls within those 60 seconds; or
  - the tab is hidden.
  When a shown due time is reached, a single refresh at that time is expected (FR-016, FR-027).
- **SC-006**: For 100% of the repeat rules in the test set (including weekday ranges, steps,
  month-end and a daylight-saving timezone), the first previewed fire time equals the next
  run time the system assigns on creation.
- **SC-007**: For every rule the system checks on create and push input (field required,
  length, range, format, future time, readable rule), invalid input is pointed out next to
  its field before submission, so that in the test set no form submission is refused by the
  system for such a rule.
- **SC-008**: In the push simulator, sending one request 20 times, in either mode, shows
  exactly 1 created and 19 replayed, and 1 distinct schedule, in 100% of runs, and the system
  holds exactly one schedule for that key.
- **SC-009**: Every error shown to the operator includes a plain-words message and a
  correlation id. No screen ever shows a stack trace or a raw response body.
- **SC-010**: Every invalid lifecycle action (pause, resume or cancel from a state that does
  not allow it) is not offered by the screen. When one is attempted through a race, the
  refusal is shown and the screen ends in the true current state in 100% of tests.
- **SC-011**: Screens are fully usable with the keyboard alone, and every form field has a
  visible label.
- **SC-012**: For a test set of schedules whose input and results contain HTML, scripts and
  links, 0 scripts run and 0 remote resources load when their list rows and detail screens
  are viewed.

## Assumptions

### Taken from `docs/requirements.md` (reference notes)

Each item below is adopted from the reference notes and is not decided by the user's
request. `/speckit-clarify` can confirm or change them.

| # | Assumption | Source in `docs/requirements.md` |
|---|---|---|
| A1 | The dashboard has four parts: list, detail (runs and attempts), create, and push simulator. | §4 "Frontend" |
| A2 | A schedule is the definition, each execution is a run, and each run may have several attempts. The dashboard presents data in these three levels. | §4 "Schedule vs run" |
| A3 | Schedule statuses are active, paused, cancelled and completed. Run statuses are pending, running, retrying, success, failed and cancelled. | §4 "Status sets" |
| A4 | Exactly one of a one-off time (in the future) or a 5-field repeat rule is given. A repeat rule has a named timezone, defaulting to Asia/Ho_Chi_Minh. | §4 "One-off vs recurring" |
| A5 | Push requires an idempotency key and a source. The same key with the same request returns the existing schedule. The same key with a different request is a conflict. Create accepts an optional idempotency key. | §4 "Push vs create", "Idempotency" |
| A6 | Pause and resume exist alongside cancel. Cancel applies to active and paused schedules; a run already executing finishes. | §4 "Pause / resume", "Cancel scope" |
| A7 | Every attempt records its planned time, start, finish and lateness, and the dashboard shows them. | §4 "Actual run time" |
| A8 | A recurring fire that arrives while the previous run is still running is recorded as a cancelled run with an "overlap skipped" reason, which the dashboard explains in plain words. | §4 "Overlap" |
| A9 | File-import input comes from uploaded files and from relative paths in the read area. Formats are CSV and JSON. | §4 "File import input" |
| A10 | The form template is inline JSON: field definitions (key, type, required, default) plus an output shape with `{{key}}` placeholders. | §4 "Form template" |
| A11 | Times are stored and transported in UTC. | §4 "Time" |
| A12 | The list and detail views cover the brief's status requirement (list and detail), and the push simulator demonstrates the idempotency requirement (no duplicate on repeated push). | §2 FR08, FR09; §5 |

### Taken from earlier features and other reference notes

- The status sets, cancel reasons, attempt outcomes, error codes, list filters and sorts,
  page sizes, field limits, upload limits (10 MB per file, at most 20 files, `.csv`, `.json`
  and `.txt`) and result layouts are those already fixed by features 002–004 and documented
  in `docs/api-contract.md`. The dashboard adds none.
- Pause holds the upcoming run and resume hands it off again, replacing a late recurring run
  with the next occurrence (`specs/002-schedule-api`, clarification 2026-12-04). The
  dashboard shows the result and does not explain the rule itself.
- The four screens, the cron preview of 5 fire times, the per-type result viewer, the
  5-second update target (refresh about every 3 seconds) and the fetch policy follow
  `docs/architecture.md` §10 and constitution Principle IX. There are two deliberate
  differences from §10, both decided in Clarifications 2026-12-06:
  - the list also refreshes itself while it shows work in progress (§10 has it only on
    the detail screen);
  - polling is limited to runs whose due time has been reached, not every pending run,
    which keeps within Principle IX's "only while non-terminal".
- The readiness indicator delivered by feature 001 stays in the header.

### Other assumptions (reasonable defaults chosen for this spec)

- **No sign-in**: the dashboard is an internal tool for a single trusted operator group, as
  the system behind it has no user accounts (features 001–004). Access control is out of
  scope.
- **Scope boundaries**: these are out of scope:
  - editing a schedule after creation, and deleting schedules (the system offers neither);
  - browsing or exporting imported records;
  - managing or deleting uploaded files;
  - live push from the system (updates are fetched by the dashboard);
  - a mobile-specific layout: the target is a desktop browser window at least 1,280 px
    wide, and narrower windows only need to stay usable;
  - languages other than English;
  - dark mode.
- **Cron preview source** (decided in Clarifications, 2026-12-06): the preview comes from a
  new read-only entry point of the system that reuses its own next-run calculation
  (FR-034a). This is the one HTTP contract change of this feature. `/speckit-plan` MUST
  record its shape and reason, and the OpenAPI docs, README and API collection MUST include
  it.
- **Create idempotency**: the create form protects against double submission by giving each
  filled-in form its own idempotency key (FR-038), using the optional key that create
  already accepts. A refused request does not use up the key, because nothing is stored.
- **Form-fill editing** (decided in Clarifications, 2026-12-06): field definitions as rows,
  data inputs generated from them, output shape as JSON text (FR-031). Data for a field
  whose key is empty or repeated is not generated until the row is fixed. The duplicate or
  empty key is shown as a problem on the row.
- **Push simulator defaults**: count 1–20, default 5; mode "one after another" by default;
  sample source `dashboard-sim`; sample email to a test address, which in development is
  captured locally and never delivered (constitution Principle VII). The simulator sends
  real pushes, so the schedules it creates are real and run like any other.
- **Runs page size** on the detail screen is 20, matching the system's default.
- **Default list page size** is 20, matching the system's default.
- **Timezone list**: the recurring timezone is chosen from the standard named zones known
  to the browser, with Asia/Ho_Chi_Minh first.
- **Accessibility**: keyboard operation, visible labels and badges that do not rely on
  colour alone (FR-006, SC-011). A formal accessibility audit is out of scope.
