# UI contract delta: dashboard redesign

**Feature**: 006-ui-design | **Base contract**: [005 contracts/web-ui.md](../../005-web-dashboard/contracts/web-ui.md)

The 005 UI contract stays in force. **Unchanged**:
- §1 Routes;
- §2 Service modules;
- §3 Query keys and invalidation;
- §4 Refresh rules;
- §7 Lint guard.

This file lists only:
1. the invariants the redesign must keep (asserted by the unchanged 005 tests);
2. the new observable structure (asserted by new 006 tests).

There is **no HTTP contract change**: no endpoint, payload, header or error code changes. The
OpenAPI spec, README API section and Bruno collection are not touched.

---

## 1. Preserved invariants (from the 005 tests; FR-003, SC-001)

| # | Invariant |
|---|---|
| I-1 | Exactly one `navigation` named **Main**, holding links named exactly **Schedules**, **Create** and **Push simulator**. The current one has `aria-current="page"` (005 rules: Schedules = list + detail; Create = `/schedules/new` only) |
| I-2 | On every screen, exactly **one** link named **Schedules** (the sidebar item) |
| I-3 | List: exactly one button **Clear filters** while results show. In each empty state, the title element's parent contains its action: **Clear filters** for "No schedules match these filters", and the link **Create a schedule** (`href=/schedules/new`) for "No schedules yet" |
| I-4 | List controls labelled exactly **Status**, **Type**, **Last run**, **Source**, **Sort**, **Page size** stay in the DOM at all times (the "More filters" panel is hidden by CSS only). No other element carries those exact labels |
| I-5 | List table: column headers **Type, Status, Timing, Source, Last run, Next run, Created**. The first cell is a link whose name contains the type label. "No run yet" and "—" are kept |
| I-6 | Buttons **Refresh**, **Retry**, **Previous page**, **Next page**; texts "Page x of y", "N schedules", **Up to date** / **Updating every few seconds** in a polite live region |
| I-7 | Create: the form is named **Create schedule**. Radios are named exactly by the task type (**Email**, **File read**, …) and by **Once** / **Recurring**. The **Advanced settings** button has `aria-expanded`, and "Max attempts" is absent while closed. There is one submit button, **Create schedule** (**Creating…** while busy). The only heading named **Create schedule** is the page `h1` |
| I-8 | Field labels unchanged (Subject, Run at, Rule, Timezone, Max attempts, Timeout (ms), Idempotency key, Source, Count, …). Help buttons sit outside the labels and are named `About <term>` |
| I-9 | CronPreview (Timing section) keeps its region named **Preview** and its texts: "Calculating…", "Invalid: …", "Preview unavailable…", "Your time (…)". The create summary uses **different** words for the same states |
| I-10 | Detail: `h1` "{Type} schedule". The status badge is a `span` inside a `<header>`, and its label is its own text node. Buttons **Pause**, **Resume**, **Cancel**; Cancel opens an `alertdialog` with the 005 texts; **Keep schedule** / **Cancel schedule** |
| I-11 | Detail: definition texts unchanged (rule, description, source, idempotency key, max attempts as "5", "20 000 ms", the id). Key figures never repeat any of these exact strings, and never use the `definition`/`term` roles, so `getByRole("definition", { name: "Next run" })` still finds exactly one element |
| I-12 | Detail: table **Attempts**, "No runs yet", "Schedule not found" + link **Back to schedules**, "Last updated …" + `data-stale` on the container holding the status badge |
| I-13 | Push: labels **Idempotency key**, **Source**, **Count**; radios **One after another** / **All at once**; button **New key**; submit **Send** / **Sending…**. Every control is disabled while a batch runs |
| I-14 | Push: the payload fields (type radios, Subject, recipients, timing, Advanced trigger) stay in the DOM while "Payload and timing" is collapsed |
| I-15 | Push: table **Push results**; the line "Sent N · Created c · Replayed r · Conflict k · Error e · Distinct schedules d" as one element; the verdict strings from `verdictOf` as their own element |
| I-16 | Readiness indicator texts: **Checking API…**, **API ready**, **API not ready** + "down: …", **API unreachable**, button **Recheck**. No polling |
| I-17 | Unknown route: the text **Page not found** |
| I-18 | Every alert keeps its 005 role (`alert` for errors and refusals, `status` for notices and the push summary) and its message text. A screen state shows as many `alert` elements as in 005: the 005 tests query `getByRole("alert")` / `queryByRole("alert")` unscoped, so new alerts (callout, preview states, notices) never use `role="alert"`, and no alert nests a second role |

---

## 2. Application shell (`src/app/layout.tsx`)

```text
<div shell>
  <header topbar, below md only>  [menu button "Open navigation" | "Close navigation"] product name
  <aside id="sidebar">            product name + short tagline
     <nav aria-label="Main">
        <p>Scheduling</p>  Schedules (ListChecks) · Create (CalendarPlus)
        <p>Tools</p>       Push simulator (Send)
     </nav>
     <footer>             "System" caption + ReadinessIndicator
  </aside>
  <div backdrop, below md, while open, aria-hidden, click closes>
  <main id="main">        <Outlet/> within the max content width
```

- A **"Skip to content"** link is the first focusable element and targets `#main`.
- The current nav item shows the accent bar, the surface-muted background and semibold text,
  plus `aria-current="page"`.
- **Below `md`**:
  - the aside is off-canvas while closed: `invisible`, so it is out of the tab order;
  - open: the overlay, with focus on the current item;
  - Escape or the backdrop closes it and returns focus to the menu button;
  - choosing an item closes it.
- **At `md` and wider**: the menu button and backdrop are not rendered visibly (CSS), and the
  aside is a sticky column.

**New tests (006)**:
- the menu button toggles `aria-expanded`;
- Escape closes and returns focus;
- clicking a nav item closes;
- the nav items have their group headings and icons are `aria-hidden`;
- I-1 holds on all routes, including a detail path.

---

## 3. Shared components (`src/shared/ui/`)

| Component | Contract |
|---|---|
| `page-header.tsx` | `title` (h1), `description` (one sentence), `actions?`, `breadcrumb?: { to, label }[]` → `<nav aria-label="Breadcrumb">` with the last item as `aria-current="page"` text. Breadcrumb links never use the label "Schedules" (I-2); the list link reads **All schedules** |
| `alert.tsx` | `tone: "error" \| "warning" \| "info" \| "success"`, `title?`, `children`, `role?` (the caller keeps the 005 role; **no role when omitted**, never derived from `tone`; set on the root only), `action?`. Shows an icon per tone |
| `error-state.tsx` | rebuilt on `Alert`: same message, "Code …", "Reference …", and Retry (I-18) |
| `empty-state.tsx` | `icon`, `title`, `description?`, `action?`. Title and action are siblings in one container (I-3) |
| `disclosure.tsx` | `label`, `summary?` (one line shown in the trigger), `open`, `onOpenChange`, `forceOpen?`. Trigger: a `button` with `aria-expanded` and `aria-controls`. Panel: always mounted, with `data-state`, and hidden by CSS while closed (I-4, I-14) |
| `help-tip.tsx` | `term`, `children` (text). A ghost icon button named `About <term>` opens a Radix Popover |
| `relative-time.tsx` | `iso`, `now`. Renders `<time dateTime tabIndex=0>` with the relative text, and a Tooltip with the exact time in the browser zone (FR-033) |
| `stat.tsx` | `label`, `value`, `caption?`, `tone?`. The value uses `tabular-nums` |
| `status-badge.tsx` | unchanged API. Adds a tone icon (`aria-hidden`) before the label |
| `task-type-icon.tsx` | `type` → its icon (`aria-hidden`) from `taskTypePresentation` |
| `skeleton.tsx` | unchanged API. Callers compose shaped placeholders |

---

## 4. Screens

### 4.1 Schedules list

- **PageHeader**:
  - title "Schedules";
  - description "Every scheduled task, its timing and how its runs went.";
  - actions: live text (I-6), Refresh, **New schedule**.
- **Status toggle group** (`role="group"`, name "Filter by status"): All, Active, Paused,
  Cancelled, Completed (the order of `ScheduleStatus.options`), each a `button` with
  `aria-pressed`.
- **Primary row**:
  - Source input (I-4) with HelpTip and placeholder "e.g. erp";
  - "More filters" disclosure trigger. Its summary reads "N active" when
    `moreFiltersCount(params)` > 0.
- **More filters panel**: Status, Type, Last run, Sort, Page size. It opens only on the user's
  click (research R5); applied values stay visible as chips.
- **Chips row**, shown when at least one chip exists:
  - one chip per `filterChips(params)`, each with a remove button `Remove <label>: <value>`;
  - then **Clear filters** (I-3).
- **Table card**:
  - rows ≥ 48 px;
  - the Type cell: icon, then the link (type label and short id);
  - Timing: once as `RelativeTime`, or the rule in `code` with its zone below;
  - Last run: badge + `RelativeTime`;
  - Next run and Created: `RelativeTime`;
  - one `useNow(30_000)` for the table.
- **Empty states**:
  - **No schedules yet**: a three-step guide (1 Choose a task type, 2 Set the timing, 3 Follow
    the runs) and **Create a schedule**;
  - **No schedules match these filters**: **Clear filters**.

**New tests (006)**:
- clicking a status button writes `status` exactly as the select does, and "All" removes it;
- chips render for address values while More filters is closed;
- removing one chip clears only that key and resets the page;
- More filters `aria-expanded` stays false even when the address has `type`, and its name then
  includes "1 active";
- a relative time cell has `dateTime`, and after focus `findByRole("tooltip")` shows the exact
  time.

### 4.2 Create schedule

- **PageHeader**:
  - breadcrumb "All schedules › New schedule";
  - title "Create schedule";
  - description "Choose what to run and when; the summary shows what will be created.";
  - no New schedule action.
- **Layout**: at `xl`, `grid-cols-[minmax(0,1fr)_20rem]`; below `xl`, one column with the
  summary after the form.
- **Sections** (cards with a number badge and a heading):
  1. **Task type**: type cards (research R8).
  2. **Task details**: the chosen type's fields.
  3. **Timing**: `TimingFields`, including `CronPreview`.
  4. **Advanced**: `AdvancedFields`, unchanged behaviour.
- **Summary panel**: sticky at `xl`. Contents in order:
  - alerts: root refusal, idempotency conflict + **Start a new form**, failure `ErrorState`;
  - the type (icon, name, description);
  - the timing words;
  - the next runs (up to 3);
  - the advanced words;
  - the submit button.
  Below `xl`, the panel's submit bar is `sticky bottom-0` within the form container, so it
  stays reachable while scrolling (FR-044).
- **Help** on: Rule, Timezone, Max attempts, Timeout. The create form has no idempotency key or
  source field; their help is on the push simulator and the list's Source filter (FR-043).
- **Examples** on every free-text field (FR-043): appended hints, data-model §2.2 and T050.
- **Notices** ("This time has passed", the preview's invalid and unavailable states, the upload
  status) use `Alert`, with unchanged texts and roles (FR-071).

**New tests (006)**:
- choosing a card updates the summary name;
- a recurring rule shows the summary description and next runs, with **one** `previewCron`
  call per debounced rule;
- each help button opens text that names its term;
- the summary never changes a value (the submitted request equals the 005 request for the
  same inputs).

### 4.3 Schedule detail

- **Header** (extended `ScheduleHeader` inside `<header>`):
  - breadcrumb "All schedules › {Type} schedule";
  - type icon, `h1`, status badge;
  - id + copy;
  - live text (moved here, still `aria-live="polite"`);
  - lifecycle buttons, each with a Tooltip (research R10).
- **Key figures** (outside `<header>`): Next run, Last run, Runs, Retry policy (data-model
  §3.4).
- **Body**: at `xl`, Runs on the left and Definition + Input on the right; stacked below `xl`.
- **Not found**: `EmptyState` "Schedule not found" with **Back to schedules**.

**New tests (006)**:
- key figures from a fixture: relative next run, last-run badge, "N runs", "N attempts · X s
  timeout";
- lifecycle tooltips on focus, queried with `findByRole("tooltip")`, because Radix renders
  tooltip text twice;
- I-11 still holds (unique texts).

### 4.4 Push simulator

- **PageHeader**: title "Push simulator", a description, action **New schedule**.
- **Info `Alert`** (`role="status"`): "Idempotent push: several pushes that share one key must
  create one schedule; every repeat answers with that same schedule."
- **Layout**: at `xl`, `grid-cols-2`, configuration left and results right; stacked below.
- **Configuration card**:
  - **Step 1, Request**: key with **New key**, source, count, mode;
  - **Step 2, Payload and timing**: a disclosure with a summary line. It opens on a form error
    in its fields (research R5). When the once time is past, its summary says "time has
    passed", but it does not open;
  - the **Send** button.
- **Results card**:
  - before the first batch: an `EmptyState` "No pushes sent yet";
  - after: four `Stat`s (Sent, Created, Replayed, Errors);
  - the expected-outcome row: icon + "Passed" / "Not passed" + "Expected: 1 created, N−1
    replayed";
  - the 005 summary line and verdict (I-15);
  - `ResultsTable`.

**New tests (006)**:
- step 2 is collapsed by default and opens on a payload error. It stays collapsed, with "time
  has passed" in its name, once the prefilled time has passed;
- figures and pass/fail text for a held run and a not-held run (text, not only colour).

### 4.5 Not found

PageHeader "Page not found" + `EmptyState` "There is nothing at this address." + link **Back to
schedules** (I-17).

---

## 5. Motion and responsiveness

- Every animation uses a `motion-safe:` variant (`animate-spin` on Refresh, the polling dot's
  pulse). Under `prefers-reduced-motion: reduce`, transitions are near zero (FR-072).
- From 360 px to 1,920 px, no horizontal page scroll:
  - tables scroll inside `Table`'s wrapper;
  - long values use `break-words` (definitions, payloads) or `truncate` with a `title` (list
    cells, chips, results).
