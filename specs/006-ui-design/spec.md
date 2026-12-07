# Feature Specification: Dashboard UI Redesign

**Feature Branch**: `006-ui-design`

**Created**: 2026-12-06

**Status**: Draft

**Input**: User description: "006-ui-design. Left sidebar. Default is white. UI design following English. Giữ nguyên logic hiện tại (keep the current logic unchanged)."

## Overview

Feature 005 delivered a working operator dashboard with four screens: schedules list, schedule
detail, create schedule and push simulator. It behaves correctly, but it looks and reads like a
first draft:

- navigation is a thin row of three text links;
- screens are narrow and stack everything in one column;
- the create form is one long card split by plain dividers;
- the list shows seven filter controls side by side;
- technical terms (idempotency key, cron rule, max attempts, timeout, source) are not explained;
- empty and error screens say what happened but not what to do next.

This feature redesigns how the dashboard **looks and guides the operator**, without changing
what it **does**. It introduces:

- an application shell with a **left sidebar** for navigation and system readiness;
- a **white (light) visual theme** with one consistent set of colours, spacing, type and icons;
- wider, multi-column page layouts that use the screen;
- a guided, sectioned create form with a live summary;
- in-context help for technical terms and next-step guidance in empty and error states.

Every behaviour defined by feature 005 stays exactly as it is: the same screens, addresses,
data, refresh rules, validation, error handling, confirmations and requests to the system.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Navigate the dashboard from a left sidebar (Priority: P1)

An operator opens the dashboard and sees a left sidebar that names the product, lists every
screen grouped by purpose (scheduling: Schedules, Create; tools: Push simulator), each with an
icon, highlights the screen they are on, and shows whether the system is ready. The main area
to the right shows the current screen under a page header that names it, explains it in one
sentence and offers its main actions.

**Why this priority**: The shell frames every other screen. Delivering it alone already gives
the whole dashboard the new look and a clearer way to move around.

**Independent Test**: Open each screen in turn from the sidebar on a desktop-size window and on
a phone-size window; check that the right item is highlighted, the readiness state is visible,
and every screen still works as in 005.

**Acceptance Scenarios**:

1. **Given** any screen, **When** the operator looks at the sidebar, **Then** it shows the
   items "Schedules", "Create" and "Push simulator", each with an icon, and marks the current
   one as the current page.
2. **Given** the schedule detail screen, **When** the operator looks at the sidebar, **Then**
   "Schedules" is marked current (detail belongs to Schedules; Create does not).
3. **Given** the system is not ready, **When** the operator looks at the sidebar, **Then** the
   readiness indicator says so in text, not only by colour.
4. **Given** a phone-size window, **When** the operator opens the dashboard, **Then** the
   sidebar is hidden behind a menu button and opens as an overlay that closes after choosing a
   screen or pressing Escape.
5. **Given** any screen other than Create, **When** the operator looks at the page header,
   **Then** a "New schedule" action is available there.
6. **Given** an unknown address, **When** the operator opens it, **Then** a "Page not found"
   screen explains the problem and offers a way back to Schedules.

---

### User Story 2 - Find and monitor schedules on a clearer list (Priority: P1)

The operator opens Schedules and sees a page header with a short explanation, a live
"Up to date" / "Updating every few seconds" indicator, Refresh and New schedule. Quick status
buttons (All plus each schedule status) sit above the table. A primary filter row holds the source
search and a "More filters" toggle that reveals type, last run, sort and page size. Every filter
in effect is shown as a removable chip. The table uses taller rows, a task-type icon, the rule
shown as code, and relative times ("in 5 min") with the exact time available on hover or focus.

**Why this priority**: The list is the screen operators use most; it is where monitoring
happens.

**Independent Test**: With seeded schedules, filter by status button, by source and by a "More
filters" control, remove one chip, clear all, change page; confirm the results, the address and
the refresh behaviour are the same as in 005.

**Acceptance Scenarios**:

1. **Given** the list, **When** the operator picks a status button, **Then** the list shows only
   schedules with that status and the address records the filter exactly as the Status filter
   did in 005.
2. **Given** filters in effect, **When** the operator looks above the table, **Then** each one
   is shown as a chip naming the filter and its value, and removing a chip removes only that
   filter.
3. **Given** "More filters" is collapsed, **When** the address already contains a type, last
   run, sort or page size value, **Then** that value is still applied and visible as a chip.
4. **Given** a time in a table cell, **When** the operator hovers or focuses it, **Then** the
   exact time in their timezone is shown.
5. **Given** no schedules exist, **When** the list loads, **Then** an empty state explains the
   three steps (choose a task type, set the timing, follow the runs) and offers "Create a
   schedule".
6. **Given** filters that match nothing, **When** the list loads, **Then** an empty state says
   so and offers "Clear filters".

---

### User Story 3 - Create a schedule with a guided form and live summary (Priority: P1)

The operator opens Create and fills a form split into numbered sections: (1) Task type, shown
as large selectable cards with an icon and a one-line description; (2) Task details, the fields
of the chosen type with hints and examples; (3) Timing, a Once / Recurring choice, the run time
or the rule and timezone, and the existing preview of upcoming runs; (4) Advanced, collapsed by
default. A summary panel beside the form (below it on small screens) restates the chosen type
and timing in words, and holds the Create schedule button.

**Why this priority**: Creating a schedule is the task where operators most need guidance; the
current single long card gives none.

**Independent Test**: Create one schedule of each task type, once and recurring, including a
submission with invalid fields and one refused by the system; confirm the same validation,
messages, requests and navigation as in 005.

**Acceptance Scenarios**:

1. **Given** the create screen, **When** the operator chooses a task type card, **Then** only
   that type's fields are shown, as in 005, and the summary names the chosen type.
2. **Given** a recurring timing with a valid rule, **When** the operator edits it, **Then** the
   summary shows the rule's description and the upcoming runs from the same preview as 005.
3. **Given** the Advanced section is collapsed, **When** an Advanced field has a validation
   error on submit, **Then** the section opens and the error is visible.
4. **Given** a technical field on the form (rule, timezone, max attempts, timeout), **When**
   the operator activates the help icon beside it, **Then** a short explanation in plain words
   is shown. The same help appears wherever idempotency key and source are entered (push
   simulator, list Source filter).
5. **Given** a phone-size window, **When** the operator scrolls the form, **Then** the Create
   schedule action stays reachable at the bottom of the screen.
6. **Given** the system refuses the request, **When** the answer arrives, **Then** the same
   messages as in 005 are shown, styled as alerts at the top of the summary or form.

---

### User Story 4 - Inspect and control a schedule on a two-column detail screen (Priority: P2)

The operator opens a schedule and sees a header with the type icon, title, status badge, the
copyable id, the live indicator and the allowed lifecycle actions (each with a short tooltip of
what it does). Below it a row of key figures (next run, last run status, number of runs, max
attempts and timeout). On wide screens the runs (table, pages, attempts, results) take the main
column and the definition and input sit in a side column; on narrow screens they stack.

**Why this priority**: Detail is used after finding a schedule; it already works, so the gain
is clarity rather than capability.

**Independent Test**: Open an active, a paused, a completed and an unknown schedule; pause,
resume and cancel; page through runs; confirm behaviour matches 005.

**Acceptance Scenarios**:

1. **Given** a schedule, **When** the detail screen loads, **Then** runs and definition are both
   visible without any extra click.
2. **Given** a lifecycle action button, **When** the operator hovers or focuses it, **Then** a
   tooltip explains its effect; Cancel still asks for confirmation as in 005.
3. **Given** an unknown schedule id, **When** the screen loads, **Then** a "Schedule not found"
   empty state offers "Back to schedules".
4. **Given** the system stops answering after the screen loaded, **When** a refresh fails,
   **Then** the last data stays visible, dimmed, with "Last updated …" and a Retry, as in 005.

---

### User Story 5 - Run the push simulator with configuration and results side by side (Priority: P3)

The operator opens Push simulator and reads a short callout explaining idempotency (several
pushes with one key create one schedule). Configuration sits on the left: step 1 key, source,
count and mode; step 2 the prefilled payload and timing, collapsed by default. Results sit on
the right: figures for sent, created, replayed and errors, the expected outcome ("1 created,
N−1 replayed") with a clear pass or fail mark, and the results table.

**Why this priority**: A demonstration tool used occasionally; it benefits from the shared look
but is the least used screen.

**Independent Test**: Send 5 pushes sequentially and in parallel, with the same key and after
New key; confirm the results and summary values match 005.

**Acceptance Scenarios**:

1. **Given** a finished batch where every answer names one schedule, **When** the results show,
   **Then** the expected-outcome line is marked as passed.
2. **Given** a batch where answers name different schedules or some fail, **When** the results
   show, **Then** the expected-outcome line is marked as not passed, in text as well as colour.
3. **Given** a batch in flight, **When** the operator looks at the configuration, **Then** every
   control is disabled, as in 005.

---

### Edge Cases

- **Long values**: a long source, file path, idempotency key or rule must wrap or truncate with
  the full value available; it must not widen the layout or overlap other content.
- **Narrow windows** (down to 360 px wide): every screen is usable without horizontal page
  scrolling; wide tables scroll inside their own area.
- **Very wide windows**: content is limited to a comfortable reading width and does not stretch
  edge to edge.
- **Collapsed sections hiding state**: a collapsed "More filters" or "Advanced" section must
  never hide an applied filter or a validation error (chips and auto-open cover this).
- **Keyboard only**: every control, status button, chip, help icon, card choice and the mobile sidebar can
  be reached and used with the keyboard, with a visible focus indicator.
- **Reduced motion**: when the operator's system asks for reduced motion, spinners, pulsing
  indicators and transitions are minimised.
- **Relative times near now**: a time within the last or next minute reads "just now" /
  "in less than a minute" rather than "0 min".
- **Unknown task type or status label** (not expected, but defensive): the badge or card still
  shows the raw value in text.

## Requirements *(mandatory)*

### Functional Requirements

**Preserved behaviour**

- **FR-001**: Every behaviour specified in feature 005 MUST remain unchanged: screens and their
  addresses, address-held filters and pages, the data requested and when, polling rules,
  validation, error and stale-data handling, confirmations, disabled-while-pending actions,
  plain-text rendering of schedule content, and navigation after create.
- **FR-002**: The redesign MUST NOT add, remove or change any request the dashboard sends to the
  system, nor any data it stores in the browser.
- **FR-003**: The names by which controls, fields, tables, links and messages are identified to
  assistive technology in 005 MUST stay the same (for example the navigation items, the Pause,
  Resume, Cancel, Retry, Refresh, Clear filters, New key and Send buttons, field labels such as
  Source, Count, Run at and Idempotency key, and the Attempts and Push results tables), so that
  existing automated checks keep passing unchanged.
- **FR-004**: All interface text MUST be in English.

**Visual foundation**

- **FR-010**: The dashboard MUST use a white (light) theme by default: white content surfaces
  on a very light neutral background, dark text, and one accent colour for primary actions and
  the current navigation item. A dark theme is out of scope.
- **FR-011**: Colours, spacing, corner radii, shadows and type sizes MUST come from one shared
  set of design values, used by every screen.
- **FR-012**: Text and essential graphics MUST meet WCAG 2.1 AA contrast; colour MUST never be
  the only cue for a status, result or error.
- **FR-013**: Each task type MUST have its own icon and a one-line description, used
  consistently wherever the type appears (list rows, type cards, detail header).
- **FR-014**: Status badges MUST show a text label plus an icon or marker in the status's tone.

**Application shell**

- **FR-020**: Every screen MUST be shown inside a shell with a left sidebar holding the product
  name, the grouped navigation items with icons, and the system readiness indicator.
- **FR-021**: The current navigation item MUST be marked visually and as the current page, with
  the same rules as 005 (Schedules covers list and detail; Create covers only the create form).
- **FR-022**: Below a tablet-size width the sidebar MUST collapse behind a menu button and open
  as a dismissible overlay (closed by choosing an item, pressing Escape or clicking outside).
- **FR-023**: Each screen MUST start with a page header giving its title, a one-sentence
  description, and its main actions; screens below the list level MUST also show a breadcrumb
  back to their parent.

**Schedules list**

- **FR-030**: The list MUST offer status buttons (All and each schedule status; a single-choice
  filter, not a tab panel) that set the same
  status filter as 005's Status control; the Status control remains available.
- **FR-031**: The source search MUST stay in the primary filter row; type, last run, sort and
  page size MUST sit in a "More filters" area that is collapsed by default and opens on demand.
- **FR-032**: Every filter in effect MUST be shown as a removable chip; removing a chip MUST
  clear only that filter, and "Clear filters" MUST clear all of them.
- **FR-033**: Times in the table MUST be shown relative to now, with the exact time in the
  browser timezone available on hover and keyboard focus.
- **FR-034**: Empty states (no schedules; no match) MUST explain the situation and offer the
  next step as an action.

**Create schedule**

- **FR-040**: The form MUST be presented as numbered sections: Task type, Task details, Timing,
  Advanced. Advanced MUST be collapsed by default and MUST open automatically when one of its
  fields has an error.
- **FR-041**: Task types MUST be chosen from selectable cards showing icon, name and
  description; the choice MUST still behave as a single-choice control for keyboard and
  assistive technology.
- **FR-042**: A summary panel MUST restate the chosen type and timing in words, show the
  upcoming runs already provided by the preview, and hold the submit action. It MUST only
  reflect what the form already holds; it MUST NOT change any value.
- **FR-043**: Each technical field (idempotency key, source, rule, timezone, max attempts,
  timeout), on every screen where it appears, MUST have a help control that shows a short
  plain-language explanation, and each free-text field MUST show an example of a valid value.
- **FR-044**: On small screens the submit action MUST stay reachable while scrolling.

**Schedule detail**

- **FR-050**: The header MUST show the task type icon, title, status badge, copyable id, live
  indicator and the allowed lifecycle actions, each action with a tooltip describing its effect.
- **FR-051**: A row of key figures MUST show next run, last run status, number of runs, and max
  attempts with timeout, using only data the screen already receives.
- **FR-052**: On wide screens runs MUST occupy the main column and definition with input the
  side column; both MUST be visible without extra clicks.

**Push simulator**

- **FR-060**: The screen MUST open with a short explanation of idempotent push.
- **FR-061**: Configuration and results MUST be shown side by side on wide screens; the
  prefilled payload and timing section MUST be collapsed by default and open on any error.
- **FR-062**: Results MUST show sent, created, replayed and error counts, and whether the
  expected outcome was met, in text as well as colour, computed from the summary 005 already
  produces.

**Feedback and states**

- **FR-070**: Loading states MUST use placeholders shaped like the content they replace.
- **FR-071**: Error, warning and information messages MUST share one alert style with an icon,
  a title and the existing message text, and keep their existing alert semantics.
- **FR-072**: Motion (spinners, pulsing indicators, transitions) MUST be reduced when the
  operator's system requests reduced motion.

### Key Entities *(include if feature involves data)*

No new data. The redesign only presents the entities defined in 005 (schedule summary and
detail, run, attempt, push answer, readiness) and adds two static, presentation-only lookups:

- **Task type presentation**: for each task type, its icon and one-line description.
- **Field help**: for each technical field, its short plain-language explanation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of the automated checks that pass before the redesign pass after it without
  being modified.
- **SC-002**: The requests the dashboard sends while performing the 005 walkthrough are
  identical before and after the redesign (same requests, same order of user-triggered calls,
  same polling cadence).
- **SC-003**: A first-time operator can create a recurring schedule of any type, without outside
  help, in under 2 minutes.
- **SC-004**: A first-time operator can explain what idempotency key, max attempts and timeout
  mean after reading only the in-screen help.
- **SC-005**: Every screen is usable without horizontal page scrolling from 360 px to 1920 px
  wide.
- **SC-006**: An automated accessibility scan of each screen reports no serious or critical
  issues, and every status and result is distinguishable without colour.
- **SC-007**: Every screen can be fully operated with the keyboard alone.

## Assumptions

- **Scope is presentation only.** "Keep the current logic" means no change to data fetching,
  validation, form value handling, request building, routing, refresh rules or the HTTP
  contract. Only layout, styling, icons, wording of new guidance text and the arrangement of
  existing controls change.
- **"Default is white"** is read as a light theme with white surfaces as the only theme. The
  accent colour stays close to today's neutral near-black, so the look is clean rather than
  branded; the exact accent is a design detail for the plan.
- **Left sidebar** replaces the current top navigation on desktop; on small screens it becomes
  an overlay behind a menu button.
- **English only.** Existing labels are kept; new guidance text is written in English.
- **No new behaviour** beyond presentation. The following ideas from the planning discussion are
  out of scope because they would add logic: cron rule presets that fill the rule, a dismissible
  first-run welcome stored in the browser, and per-status counts on the status buttons (would need
  extra requests).
- **Status buttons and filter chips** are new controls but only drive the filters that already
  exist in 005; they do not add filter types.
- **Relative time formatting** is a new presentation helper; the exact time remains available.
- **Feature 005** must be functionally complete before this work starts; its remaining manual
  walkthrough (T085) and status update (T086) are expected to be closed first.
- **No new external libraries** are expected; the components, icons and primitives already in
  the web app are sufficient. Any exception is stated and justified in the plan.
