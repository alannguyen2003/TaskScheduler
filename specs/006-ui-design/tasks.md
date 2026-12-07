---

description: "Task list for feature 006: Dashboard UI Redesign"
---

# Tasks: Dashboard UI Redesign

**Input**: Design documents from `specs/006-ui-design/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/web-ui-delta.md](./contracts/web-ui-delta.md),
[quickstart.md](./quickstart.md)

**Tests**: required, by Constitution V and the plan:
- unit tests for every new pure function (formatting, chips, summary, figures);
- component tests for the new structure (contracts/web-ui-delta.md §2–§4).

Within each phase, test tasks come first and must fail before the matching implementation task
starts.

**The 005 tests are read-only (SC-001, FR-003).** No line of an existing `*.test.ts(x)` file,
or of `apps/web/src/test/*`, may change. New tests go in **new files**. If an existing test
fails:
- fix the component, guided by the invariants I-1…I-18 in contracts/web-ui-delta.md §1;
- never fix it by editing the test.

If a component cannot meet an invariant, stop and raise it (CLAUDE.md: ask before rewriting
tests).

**Organization**: tasks are grouped by user story (spec.md):
- US1: sidebar shell and page headers (P1);
- US2: schedules list (P1);
- US3: guided create form with summary (P1);
- US4: two-column detail (P2);
- US5: push simulator side by side (P3).

**Layer**: every file below is in **`apps/web`** (web app, imports only `@sta/contracts`). No
file in `packages/*`, `apps/api` or `apps/worker` changes, and no dependency is added.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (a different file, and no dependency on an unfinished task)
- **[Story]**: the user story the task belongs to (US1–US5)

## Path conventions

- Web code is in `apps/web/src/…`. Use the `@/` alias.
- Tests are `*.test.ts(x)` next to the code, in the `web` Vitest project (jsdom). Run one file
  with `pnpm exec vitest run --project web <path>`.
- Radix Tooltip renders its text twice: visibly, and in a hidden copy with `role="tooltip"`.
  Query tooltip text with `await findByRole("tooltip")` + `toHaveTextContent(…)`, and popover
  content through its role, never with `getByText`.
- For fetch stubs, reuse the existing helpers **without modifying them**:
  - `renderRoutes`, `jsonResponse`, `envelope`, `advanceTimers` from `@/test/render`;
  - `routeFetch`, `callsTo` from `@/test/fetch-routes`;
  - `summary`, `detail`, `page`, `runSummary`, `runView`, `uuid` from `@/test/fixtures`;
  - `renderScheduleForm` from `@/test/schedule-form-harness`.
  A new helper goes in a new file.
- Styling uses the semantic token utilities from `src/index.css` (data-model §1).
  - Raw palette classes (`neutral-*`, `red-*`, `amber-*`, `emerald-*`, `sky-*`) are allowed
    only in `src/index.css` and `src/shared/ui/`.
  - No text may use a colour lighter than `muted-foreground`.
- Icons come from `lucide-react` (names checked in data-model §1.3, §2.1, §3.6). Every icon is
  `aria-hidden`.
- Animations use `motion-safe:` variants (FR-072).
- `pnpm lint` fails on CRLF in this checkout. Run Prettier with `--end-of-line auto` (project
  memory).
- Commits: Conventional Commits, ideally one task each (for example `feat(web): …`,
  `test(web): …`, `style(web): …`).

---

## Phase 1: Setup

**Purpose**: the gate on 005, the branch and the baselines that SC-001 and SC-002 are measured
against.

- [X] T001 Check that feature 005 is closed (spec assumption). In `specs/005-web-dashboard/tasks.md`, T085 and T086 must be `[X]`, and `specs/005-web-dashboard/spec.md` **Status** must be `Implemented`. If either is still open, **stop** and tell the user that 005 T085/T086 must be closed first. Do not continue to T002
- [X] T002 Create and check out the branch `006-ui-design` from `main`. Confirm that `.specify/feature.json` has `"feature_directory": "specs/006-ui-design"`
- [X] T003 Capture the test baseline before any code change (quickstart §0):
  - `pnpm exec vitest list --project web > specs/006-ui-design/baseline-tests.txt`;
  - run `pnpm test:unit` and confirm it is green;
  - commit the baseline file (`chore(web): capture 006 test baseline`). It is deleted in T076
- [X] T004 Capture the request baseline on `main` (quickstart §2):
  - run `docker compose up -d postgres redis mailpit`, `pnpm db:migrate && pnpm db:seed` and `pnpm dev`;
  - perform the 7-step walkthrough with DevTools → Network preserved;
  - save the HAR **outside the repository** (for example the session scratchpad). Never commit it.
  - Note the path in the PR draft

**Checkpoint**: branch ready; baselines recorded.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the design tokens, the restyled primitives and the shared components that two or
more stories use (Constitution IX). They change no screen's behaviour.

**⚠️ CRITICAL**: no user story work starts until this phase is complete and every 005 test
still passes.

### Tests for the foundation (write first, see them fail)

- [X] T005 [P] Write `apps/web/src/shared/lib/time.relative.test.ts` (new file) for `formatRelative(iso, now)` (research R13). Use a fixed `now` of `2027-03-04T10:00:00Z`. Cases:
  - −30 s → "just now";
  - +30 s → "in less than a minute";
  - ±60 s boundary → "1 min ago" / "in 1 min";
  - −5 min → "5 min ago", and +5 min → "in 5 min";
  - +59 min → "in 59 min";
  - −3 h → "3 h ago";
  - +1 day → "in 1 day" (singular), and −2 days → "2 days ago";
  - +29 days → "in 29 days";
  - +31 days → a short English date ("Apr 4, 2027").

  Also assert that `formatInstant("2027-03-04T10:00:00Z", "UTC")` contains `"Mar"` (English locale)
- [X] T006 [P] Write `apps/web/src/shared/lib/presentation.test.ts` (new) for data-model §2:
  - `taskTypePresentation` returns the name (from `taskTypeLabel`), an icon component and a non-empty description for each of `FILE_READ`, `FILE_IMPORT`, `FORM_FILL` and `EMAIL`;
  - for `"UNKNOWN_X"` it returns `name: "UNKNOWN_X"` and an empty description;
  - `FIELD_HELP` has an entry `{ term, text, example? }` for `idempotencyKey`, `source`, `rule`, `timezone`, `maxAttempts` and `timeoutMs`:
    - the terms are lower case: "idempotency key", "source", "rule", "timezone", "max attempts", "timeout";
    - each text is non-empty and says what the term does (for example the idempotency text contains "same key")
- [X] T007 [P] Write `apps/web/src/shared/ui/ui-006.test.tsx` (new) for the new shared components (contracts/web-ui-delta.md §3):
  - **`StatusBadge`**: the label is the span's own text node; the icon has `aria-hidden="true"`. `<StatusBadge kind="run" status={"weird" as RunStatus} />` renders the text "weird" without throwing (spec edge case);
  - **`Alert`**: renders the title and children; keeps the `role` passed in. With `role="alert"`, `getAllByRole("alert")` has length 1. With no `role` prop and `tone="error"`, `queryByRole("alert")` and `queryByRole("status")` are both null;
  - **`ErrorState`**: still shows the message, "Code …", "Reference …" and Retry. `getAllByRole("alert")` has length **1**;
  - **`EmptyState`**: the title element's `parentElement` contains the action;
  - **`PageHeader`**: `h1` with the title; a description; the actions; with `breadcrumb`, a `navigation` named "Breadcrumb" whose last item has `aria-current="page"`;
  - **`Disclosure`**:
    - the trigger has `aria-expanded="false"` and `aria-controls` = the panel id;
    - the panel has `data-state="closed"` and its children **are in the DOM** while closed;
    - clicking toggles to `"true"` / `"open"`;
    - `forceOpen` keeps it open;
  - **`HelpTip`**: a button named "About idempotency key"; clicking shows the text; Escape closes;
  - **`RelativeTime`**: a `time` element with `dateTime` = the ISO, the relative text, `tabIndex=0`; after focusing it, `await findByRole("tooltip")` has text content `formatInstant(iso)`;
  - **`Stat`**: the label and the value
- [X] T008 [P] Write `apps/web/src/shared/schedule-form/components/field-help.test.tsx` (new). Use `renderScheduleForm` with a small component that renders `<Field name="source" label="Source" hint="…" help={{ term: "source", text: "…" }}>`. Assert:
  - `getByLabelText("Source")` still returns the input;
  - a button "About source" exists **outside** the `<label>` element;
  - the hint keeps its text

### Implementation for the foundation

- [X] T009 Add `formatRelative(iso: string, now: Date): string` to `apps/web/src/shared/lib/time.ts` with the thresholds of research R13. Pass the locale `"en"` to every `Intl.DateTimeFormat` in that file; the time zone handling is unchanged. T005 and `time.test.ts` must pass
- [X] T010 [P] Create `apps/web/src/shared/lib/presentation.ts`:
  - `taskTypePresentation(type: string)`: icon `FileSearch` / `Import` / `ClipboardPen` / `Mail`, with the name from `taskTypeLabel` and the description from data-model §2.1. The fallback is `CircleDot`, the raw value and an empty description;
  - `FIELD_HELP`: keys `idempotencyKey`, `source`, `rule`, `timezone`, `maxAttempts`, `timeoutMs`, each `{ term, text, example? }`, with the lower-case terms of T006 and the texts and examples of data-model §2.2.

  T006 must pass
- [X] T011 Add the design tokens to `apps/web/src/index.css` (data-model §1, research R2):
  - after `@import "tailwindcss";`, an `@theme` block with every colour token in §1.1 (`--color-background`, `--color-surface`, `--color-surface-muted`, `--color-border`, `--color-border-strong`, `--color-foreground`, `--color-muted-foreground`, `--color-primary`, `--color-primary-foreground`, `--color-ring`, `--color-danger`, and the success/warning/danger/info `-bg`/`-border`/`-fg` triples), plus the radius, shadow and `--font-sans` tokens in §1.2;
  - a `@layer base` that sets `body` to `bg-background text-foreground font-sans antialiased`;
  - a `@media (prefers-reduced-motion: reduce)` rule that sets `animation-duration` and `transition-duration` to `0.01ms` and `animation-iteration-count` to `1` on `*, ::before, ::after`
- [X] T012 [P] Restyle the form and action primitives with the tokens, keeping every exported name, prop and default the same:
  - `apps/web/src/shared/ui/button.tsx`: default → `bg-primary text-primary-foreground`; destructive → `bg-danger`; outline → `border-border-strong bg-surface`; focus → `ring-2 ring-ring ring-offset-2`;
  - `apps/web/src/shared/ui/input.tsx`, `select.tsx`, `textarea.tsx`, `checkbox.tsx`: `border-border-strong`, `rounded-md`, `aria-invalid` → danger border;
  - `apps/web/src/shared/ui/label.tsx`;
  - `apps/web/src/shared/ui/badge.tsx`: the tone variants use the `*-bg/*-border/*-fg` tokens
- [X] T013 [P] Restyle the container primitives with the tokens, keeping every API:
  - `apps/web/src/shared/ui/card.tsx`: `bg-surface border-border rounded-lg shadow-card`;
  - `table.tsx`: header `bg-surface-muted`, rows `h-12`, the wrapper keeps `overflow-x-auto`;
  - `tooltip.tsx`, `dialog.tsx`, `alert-dialog.tsx`: `shadow-overlay`;
  - `skeleton.tsx`, `code-block.tsx`, `copy-button.tsx`;
  - `pagination.tsx`: no `text-neutral-400` on text
- [X] T014 Add the tone icon to `apps/web/src/shared/ui/status-badge.tsx` per data-model §1.3 (`CircleCheck`, `CirclePause`, `CircleX`, `CircleDot`, `CircleMinus`). The icon is `aria-hidden`, `size-3.5`, before the label, and the label stays a direct text child of the badge `span`. Make `labelOf` defensive: when the lookup returns `undefined`, use `{ text: String(props.status), tone: "outline" }` (spec edge case: an unknown status shows its raw value). The status-badge part of T007 and `shared-ui.test.tsx` must pass
- [X] T015 [P] Create `apps/web/src/shared/ui/popover.tsx`: a shadcn-style wrapper over `Popover` from `radix-ui` (`Popover`, `PopoverTrigger`, `PopoverContent` in a Portal, `bg-surface border-border rounded-md shadow-overlay p-3 text-sm max-w-xs`)
- [X] T016 [P] Create `apps/web/src/shared/ui/alert.tsx`:
  - props `tone: "error" | "warning" | "info" | "success"`, `title?`, `children`, `role?`, `action?`, `className?`;
  - **roles**: when `role` is not passed, the component sets **no** role (no default from `tone`). When it is passed, it goes on the root element only; the icon, title and body carry no role and no `aria-live`. The 005 tests use unscoped `getByRole("alert")` and `queryByRole("alert")`, so each error state must show exactly one alert, or none (I-18);
  - the icon per data-model §1.3 (`CircleExclamationPoint`, `TriangleExclamationPoint`, `Info`, `CircleCheck`) and tone tokens.

  Then rebuild `apps/web/src/shared/ui/error-state.tsx` on it, with exactly the same text ("Code …", "Reference …") and Retry button. Pass `role="alert"` to `Alert` and remove the old wrapper's own role, so the error box renders **exactly one** `alert`
- [X] T017 [P] Create `apps/web/src/shared/ui/empty-state.tsx` (props `icon`, `title`, `description?`, `action?`, `children?`). Put the title `<p>`, the description, `children` and the action as **siblings** in one container (invariant I-3). Also create `apps/web/src/shared/ui/stat.tsx` (props `label`, `value`, `caption?`, `tone?`; the value is `text-xl font-semibold tabular-nums`). Build it from `div`/`p` elements only: **no `<dl>`/`<dt>`/`<dd>`, no `role="definition"` or `role="term"`, and no `aria-labelledby` from the value to the label**. Otherwise the "Next run" figure becomes a second definition named "Next run", and the 005 lookup `getByRole("definition", { name: "Next run" })` finds two matches (I-11)
- [X] T018 [P] Create `apps/web/src/shared/ui/page-header.tsx` (props `title`, `description?`, `actions?`, `breadcrumb?: { to?: string; label: string }[]`):
  - the breadcrumb is a `<nav aria-label="Breadcrumb">` with a `<ol>`; each item with `to` is a `Link`; the last item is a `span` with `aria-current="page"`;
  - the title is an `h1` (`text-2xl font-semibold`), then the description `p` (`text-muted-foreground`);
  - the actions sit on the right and wrap below on narrow widths
- [X] T019 [P] Create `apps/web/src/shared/ui/disclosure.tsx` (research R5). Props: `label`, `summary?`, `open`, `onOpenChange`, `forceOpen?`, `children`, `id?`.
  - The trigger is a `button type="button"` with `aria-expanded={open || forceOpen}`, `aria-controls={panelId}`, a `ChevronDown` that rotates (`motion-safe:transition-transform`), and the label plus summary.
  - The panel is **always rendered**, with `id={panelId}`, `data-state="open"|"closed"` and the class `data-[state=closed]:hidden`. Do **not** use Radix Collapsible here, and do not use the `hidden` attribute.
  - The `Disclosure` part of T007 must pass
- [X] T020 Create `apps/web/src/shared/ui/help-tip.tsx` (props `term`, `children`) on `popover.tsx` (T015):
  - the trigger is a ghost `size="icon"` button with `aria-label={\`About ${term}\`}` and a `CircleQuestionMark` icon (callers pass the lower-case `FIELD_HELP` term, so the names read "About idempotency key", "About timeout", …);
  - the content is the text.

  The HelpTip part of T007 must pass
- [X] T021 [P] Create `apps/web/src/shared/ui/relative-time.tsx` (props `iso`, `now`):
  - render `<time dateTime={iso} tabIndex={0}>` with `formatRelative(iso, now)` (T009);
  - wrap it in the existing `Tooltip` with `formatInstant(iso)` as content;
  - give it a focus ring.

  The RelativeTime part of T007 must pass
- [X] T022 [P] Create `apps/web/src/shared/ui/task-type-icon.tsx` (prop `type`, `className?`), rendering `taskTypePresentation(type).icon` with `aria-hidden`
- [X] T023 Add an optional `help?: { term: string; text: ReactNode }` prop to `Field` in `apps/web/src/shared/schedule-form/components/field.tsx` (a `FIELD_HELP` entry fits it). Render a flex row holding the existing `<Label>` and, when `help` is set, `<HelpTip term={help.term}>{help.text}</HelpTip>` **as a sibling of the label, never inside it**. Hint, error and ids are unchanged. T008 must pass
- [X] T024 Foundation checkpoint: run `pnpm test:unit`, `pnpm typecheck` and `pnpm lint`. Every 005 web test passes unchanged, and T005–T008 pass. Run `git diff main --stat -- 'apps/web/src/**/*.test.ts' 'apps/web/src/**/*.test.tsx' apps/web/src/test` and confirm it shows only new files

**Checkpoint**: the foundation is ready. Every screen already shows the new tokens, and the
stories can start.

---

## Phase 3: User Story 1: navigate from a left sidebar (Priority: P1) 🎯 MVP

**Goal**: every screen sits in a shell with a left sidebar (grouped items with icons, the
current item marked, readiness in the footer). Below 768 px it becomes an overlay. Every screen
starts with a page header; Create and Detail have breadcrumbs; and there is a "New schedule"
action everywhere but Create.

**Independent test**: quickstart §3 a–b. Open each screen from the sidebar at 1,440 px and
390 px. The right item is marked, readiness reads in text, and every screen still works as in
005 (`layout.test.tsx` unchanged and green).

### Tests for User Story 1

- [X] T025 [US1] Write `apps/web/src/app/shell.test.tsx` (new). Stub fetch like `layout.test.tsx`, with `/ready` ready, the list empty, and `GET /api/schedules/:id` → `detail()`. Assert:
  1. on `/schedules`, `/schedules/new`, `/schedules/${uuid(1)}`, `/push-simulator` and `/nowhere`:
     - exactly one `navigation` named "Main";
     - exactly one link named "Schedules" (I-1, I-2);
  2. the texts "Scheduling" and "Tools" are inside the Main nav, and every `svg` inside it has `aria-hidden="true"`;
  3. on `/schedules/${uuid(1)}`, "Schedules" has `aria-current="page"` and "Create" does not;
  4. a link "Skip to content" with `href="#main"`, and a `main` element with `id="main"`;
  5. the button "Open navigation":
     - has `aria-expanded="false"` and `aria-controls="sidebar"`;
     - clicking it gives `aria-expanded="true"` and the name "Close navigation";
     - Escape gives `"false"` again, with focus back on the button;
     - open again, then click `getByTestId("sidebar-backdrop")`: `aria-expanded="false"`, with focus back on the button;
     - open again, then click the "Push simulator" nav link: `aria-expanded="false"` and the path is `/push-simulator`;
  6. the readiness text "API ready" is inside the `aside` with `id="sidebar"`;
  7. a link named "New schedule" exists on `/schedules`, `/schedules/${uuid(1)}`, `/push-simulator` and `/nowhere`, and **not** on `/schedules/new`;
  8. on `/schedules/new` and the detail path, a `navigation` named "Breadcrumb" holds a link "All schedules" to `/schedules`;
  9. on `/nowhere`: the text "Page not found" and a link "Back to schedules"

### Implementation for User Story 1

- [X] T026 [US1] Create `apps/web/src/app/navigation.ts`:
  - move the `NAV` array out of `layout.tsx` **with the same `to`, `label` and `isActive` functions**;
  - add `group: "Scheduling" | "Tools"` and `icon` (`ListChecks`, `CalendarPlus`, `Send`), per data-model §3.6;
  - export `NAV_GROUPS` in display order
- [X] T027 [US1] Rewrite `apps/web/src/app/layout.tsx` as the shell (contracts/web-ui-delta.md §2, research R3):
  - **Skip link**: first, `sr-only focus:not-sr-only`, to `#main`.
  - **Top bar** (`md:hidden`): the product name and the menu button, with `aria-controls="sidebar"`, `aria-expanded`, the name "Open navigation" / "Close navigation", and the `Menu` / `X` icon.
  - **One `<aside id="sidebar">`**:
    - at `md`: `sticky top-0 h-screen w-60 border-r bg-surface`;
    - below `md`, while closed: `max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:-translate-x-full max-md:invisible`, plus `motion-safe:transition-[transform,visibility]`;
    - open: `translate-x-0 visible shadow-overlay`.
  - **Aside contents**:
    - the product name "Schedule Task Application" and a tagline;
    - `<nav aria-label="Main">`, with a group heading `p` per group, then the links;
    - the current link gets `aria-current="page"`, `bg-surface-muted font-semibold` and a 3 px `bg-primary` bar;
    - a footer with the caption "System" and `<ReadinessIndicator />`.
  - **Backdrop** (`md:hidden`, only while open): `aria-hidden`, with `data-testid="sidebar-backdrop"`; a click closes and focuses the menu button (ref), like Escape (FR-022, research R3).
  - **Escape**: a `keydown` listener registered in an effect only while open; it closes and focuses the menu button (ref).
  - **Opening** focuses the current nav link (ref).
  - **Nav link `onClick`** closes.
  - **`<main id="main" tabIndex={-1}>`**: `mx-auto w-full max-w-7xl px-4 py-6 md:px-6 xl:px-8`, with `<Outlet />`.
  - Only the `isActive` logic from `navigation.ts` decides the current item. T025 items 1–6 and `layout.test.tsx` must pass
- [X] T028 [P] [US1] Adapt `apps/web/src/features/system-status/components/ReadinessIndicator.tsx` to the sidebar footer: a vertical stack (badge, then "down: …", then Recheck), with full-width wrapping. **The texts, the `aria-live`, the Recheck behaviour and the no-polling are unchanged.** `ReadinessIndicator.test.tsx` must pass
- [X] T029 [P] [US1] In `apps/web/src/app/router.tsx`, render `NotFound` as:
  - `PageHeader` (title "Page not found", description "The address you opened does not match any screen.", action: a `Link` "New schedule" to `/schedules/new` styled with `buttonVariants`);
  - an `EmptyState` (icon `SearchX`, title "There is nothing at this address.", action: a `Link` "Back to schedules" to `/schedules`).

  Routes are unchanged
- [X] T030 [P] [US1] In `apps/web/src/features/schedules-list/pages/SchedulesListPage.tsx`, replace the ad-hoc title row with `PageHeader`:
  - title "Schedules";
  - description "Every scheduled task, its timing and how its runs went.";
  - actions: the existing live `p` (`aria-live="polite"`, same texts), the existing Refresh button (spinner now `motion-safe:animate-spin`), and the existing "New schedule" link.

  The body is unchanged in this task
- [X] T031 [P] [US1] In `apps/web/src/features/create-schedule/pages/CreateSchedulePage.tsx`, replace the `h1` with `PageHeader`:
  - breadcrumb `[{ to: "/schedules", label: "All schedules" }, { label: "New schedule" }]`;
  - title "Create schedule";
  - description "Choose what to run and when; the summary shows what will be created.";
  - no actions.

  The body is unchanged in this task
- [X] T032 [P] [US1] In `apps/web/src/features/schedule-detail/components/ScheduleHeader.tsx`, add above the title row a `<nav aria-label="Breadcrumb">` with "All schedules" (to `/schedules`) › "{Type} schedule" (`aria-current="page"`, **not** a `span` holding a status text). Also add a `Link` "New schedule" (outline button) to the actions area, after `{actions}`. The `h1` text and the status badge are unchanged (I-10)
- [X] T033 [P] [US1] In `apps/web/src/features/push-simulator/pages/PushSimulatorPage.tsx`, replace the title block with `PageHeader`: title "Push simulator", the existing description sentence, and action `Link` "New schedule". The body is unchanged in this task
- [X] T034 [US1] Story checkpoint: run `pnpm exec vitest run --project web`. T025 and every 005 test pass unchanged. Then run `pnpm dev`, and perform quickstart §3 a–b at 1,440 px and 390 px (overlay opens and closes, focus returns, no horizontal scroll)

**Checkpoint**: US1 delivers the new shell and look on every screen (MVP).

---

## Phase 4: User Story 2: find and monitor schedules on a clearer list (Priority: P1)

**Goal**: status buttons, a primary filter row with a "More filters" panel, removable chips
for every applied filter, a taller table with icons and relative times, and guiding empty
states. Same address, requests and polling as 005.

**Independent test**: quickstart §3 c. Filter by status button, by source and by a More-filters
control; remove one chip; clear all; change page. The address, the results and the refresh are
as in 005, and `SchedulesListPage.test.tsx` is unchanged and green.

### Tests for User Story 2

- [X] T035 [P] [US2] Write `apps/web/src/features/schedules-list/lib/filter-chips.test.ts` (new) for data-model §3.1:
  - `filterChips(DEFAULT_LIST_PARAMS)` is `[]`;
  - `{ status: "paused" }` → one chip `{ key: "status", label: "Status", value: "Paused", clear: { status: undefined } }`;
  - type `EMAIL` → value "Email"; `lastRunStatus: "failed"` → label "Last run", value "Failed"; source `erp` → value "erp";
  - `sort: "nextRunAt"` → label "Sort", value "Next run, soonest", clear `{ sort: "-createdAt" }`;
  - `pageSize: 50` → value "50", clear `{ pageSize: 20 }`;
  - chips are ordered status, type, lastRunStatus, source, sort, pageSize;
  - `moreFiltersCount` is 0 for the defaults, for `{ source: "erp" }` and for `{ status: "paused" }`; 1 for each of type, lastRunStatus, sort and pageSize alone; and 2 for `{ type: "EMAIL", pageSize: 50 }`
- [X] T036 [P] [US2] Write `apps/web/src/features/schedules-list/SchedulesListPage.redesign.test.tsx` (new). Use `renderRoutes(routes, …)` and a fetch stub serving `page([summary(…)])` (contracts/web-ui-delta.md §4.1). Assert:
  1. **Status toggle group**:
     - a `group` named "Filter by status" with buttons All, Active, Paused, Cancelled, Completed, in that order (All first, then `ScheduleStatus.options`);
     - "All" has `aria-pressed="true"` by default;
     - clicking "Paused" sets `status=paused` in the address and `aria-pressed="true"` on Paused;
     - clicking "All" removes `status`;
  2. **More filters**:
     - on `/schedules?type=EMAIL&pageSize=50`, the button with name `/^More filters/` has `aria-expanded="false"` and its name contains "2 active", and the chips "Type: Email" and "Page size: 50" are shown;
     - clicking it gives `"true"`, and clicking again gives `"false"`;
     - clicking "Paused" in the status group leaves it `"false"`;
  3. **Chips**: on `/schedules?status=active&type=EMAIL&page=2`, clicking the button "Remove Type: Email" leaves `{ status: "active" }`, with no page and no type, in the address;
  4. **Clear filters**: with no filters, no "Clear filters" button is rendered;
  5. **Relative times**:
     - with a row whose `createdAt` is 5 minutes before the fake now (`vi.setSystemTime`), the Created cell shows "5 min ago" inside a `time` element whose `dateTime` is that ISO;
     - after focusing it, `await findByRole("tooltip")` has text content `formatInstant(iso)`;
  6. **System empty state**: it shows the three step texts "Choose a task type", "Set the timing" and "Follow the runs"

### Implementation for User Story 2

- [X] T037 [US2] Create `apps/web/src/features/schedules-list/lib/filter-chips.ts`:
  - move `SORTS` here from `FiltersBar.tsx` and export it;
  - implement `filterChips(params)` and `moreFiltersCount(params)` per data-model §3.1, using `scheduleStatusLabel`, `taskTypeLabel`, `runStatusLabel` and `DEFAULT_LIST_PARAMS`;
  - update `FiltersBar.tsx` to import `SORTS` from here.

  T035 must pass
- [X] T038 [P] [US2] Create `apps/web/src/features/schedules-list/components/StatusToggle.tsx` (props `value: ScheduleStatus | undefined`, `onChange(change: ListChange)`):
  - a `div role="group" aria-label="Filter by status"`, then a segmented row of `Button`s: "All" (`onChange({ status: undefined })`), then one per `ScheduleStatus.options` with the `scheduleStatusLabel` text (`onChange({ status })`);
  - each button has `aria-pressed`; the pressed one gets `bg-surface shadow-card font-semibold`, the others `text-muted-foreground`;
  - the group scrolls horizontally on narrow screens (`overflow-x-auto`)
- [X] T039 [P] [US2] Create `apps/web/src/features/schedules-list/components/FilterChips.tsx` (props `params`, `onChange`, `onClear`):
  - render nothing when `filterChips(params)` is empty;
  - otherwise a wrapping row: one chip per item (`rounded-sm border-border-strong bg-surface` with the text "{label}: {value}", `truncate max-w-56` with `title` = the full value), each with a ghost icon button (`X`) whose `aria-label` is `Remove {label}: {value}` and which calls `onChange(chip.clear)`;
  - then **one** `Button variant="ghost"` "Clear filters" that calls `onClear` (I-3)
- [X] T040 [US2] Restructure `apps/web/src/features/schedules-list/components/FiltersBar.tsx` (research R5):
  - **Primary row**: the Source field (same `id`, label "Source", debounce, validation and error behaviour, placeholder "e.g. erp"), with `<HelpTip term={FIELD_HELP.source.term}>{FIELD_HELP.source.text}</HelpTip>` next to the label (outside it). Then a `Disclosure` trigger "More filters", whose `summary` is `${n} active` when `moreFiltersCount(params) = n > 0`;
  - **Panel**: the existing Status, Type, Last run, Sort and Page size `FilterSelect`s, unchanged in label, value and `onChange`. There is **no `forceOpen`**: the panel opens only on the user's click (local `useState(false)`), and applied values stay visible as chips (research R5);
  - **Remove** the "Clear filters" button from this component (it moves to `FilterChips`); keep the `onClear` prop only if still used, otherwise drop it and update the caller.

  `SchedulesListPage.test.tsx` (Type and Status selects, Source debounce) must pass unchanged
- [X] T041 [US2] Restyle `apps/web/src/features/schedules-list/components/SchedulesTable.tsx` (contracts §4.1). The columns, headers and link target are unchanged (I-5):
  - **Type cell**: `TaskTypeIcon` before the link; the link text keeps the type label and the short id;
  - **Timing**: once → `RelativeTime`; cron → unchanged (`code` + zone);
  - **Last run**: badge + `RelativeTime` of `finishedAt ?? scheduledAt`;
  - **Next run** and **Created**: `RelativeTime`;
  - **Source**: `truncate max-w-40` with `title`;
  - **Placeholders**: "—" and "No run yet" use `text-muted-foreground`;
  - **Loading**: keep the existing skeleton rows, sized to the new `h-12` row height so they match the loaded rows (FR-070);
  - **Clock**: call `useNow(30_000)` once in `SchedulesTable` and pass `now` down through the column `meta` or a closure. Do not call it per cell
- [X] T042 [US2] Rework the body of `apps/web/src/features/schedules-list/pages/SchedulesListPage.tsx`:
  - **Layout**: under the `PageHeader`, a card holding `StatusToggle` (`value={params.status}`, `onChange`), then `FiltersBar`, then `FilterChips` (`onChange`, `onClear`); then the table card as before (stale banner, "Last updated …", `data-stale`, `Pagination`).
  - **System-empty** (I-3): `EmptyState` (icon `CalendarPlus`, title "No schedules yet", description "Schedules run tasks for you, once or on a repeating rule."). As `children`, an `ol` with "Choose a task type", "Set the timing" and "Follow the runs", each with a one-line explanation. The action is the existing `Link` "Create a schedule".
  - **Filtered-empty**: `EmptyState` (icon `SearchX`, title "No schedules match these filters", description "Try removing a filter above.", action: the existing "Clear filters" `Button`).
  - **Unchanged**: all hooks, effects, `navigate`, `onChange` and `onClear` logic. T036 and `SchedulesListPage.test.tsx` must pass
- [X] T043 [US2] Story checkpoint: run `pnpm exec vitest run --project web apps/web/src/features/schedules-list`, then quickstart §3 c in the browser at 1,440 px and 390 px

**Checkpoint**: US1 + US2 work independently.

---

## Phase 5: User Story 3: create a schedule with a guided form and live summary (Priority: P1)

**Goal**:
- numbered sections: Task type (cards), Task details, Timing, Advanced;
- help on the technical fields, and examples on the free-text fields;
- a summary panel that restates type and timing from the existing preview and holds the submit
  button, sticky on small screens.

The same validation, requests and navigation as 005.

**Independent test**: quickstart §3 d–e. Create one schedule of each type, once and recurring,
including an invalid submit and a refused one. The messages, requests and navigation are as in
005, and `CreateSchedulePage.test.tsx`, `TimingFields.test.tsx` and the other form tests are
unchanged and green.

### Tests for User Story 3

- [X] T044 [P] [US3] Write `apps/web/src/features/create-schedule/lib/summary.test.ts` (new) for `summarizeForm(values, preview)` (data-model §3.3). Use `validEmailValues()` from the harness. Cases:
  - **type**: the name "Email" and its description;
  - **once timing**: with a `localDateTime` → text starts "Once, on "; empty → "Choose a date and time";
  - **cron timing**:
    - preview `{ kind: "ready" }` → the description and `next` = the first 3 occurrences;
    - `loading` → status "loading";
    - `invalid` → status "invalid";
    - `unavailable` → status "unavailable";
  - **advanced**:
    - empty → "System defaults";
    - `maxAttempts "5"`, `timeoutMs "20000"` → "Up to 5 attempts · 20 s timeout";
    - only one set → the partial text;
  - **purity**: the input `values` object is not mutated (deep-equal before and after)
- [X] T045 [P] [US3] Write `apps/web/src/features/create-schedule/CreateSchedulePage.redesign.test.tsx` (new). Use `renderRoutes(routes, "/schedules/new")` and `routeFetch` (contracts §4.2). Assert:
  1. **Type cards**: the radio "File read" has an accessible description equal to its data-model §2.1 description (`toHaveAccessibleDescription`); choosing it puts "File read" in the region named "Summary";
  2. **Recurring summary**:
     - choose Recurring, type `0 8 * * 1-5`, advance 400 ms (fake timers);
     - the Summary region shows the description from the stubbed preview and 3 times;
     - `callsTo(fetchMock, "GET", /\/api\/cron-preview/)` has length **1**, so the summary's shared-key query sent nothing extra;
     - with a stub that refuses the rule (`400 INVALID_CRON_EXPRESSION`), the "Invalid: …" text sits inside an element that also holds an `svg[aria-hidden="true"]` (the `Alert` style, FR-071), and the Summary region shows "Rule not valid";
  3. **Help buttons**: "About rule", "About timezone", and, after opening Advanced, "About max attempts" and "About timeout". Each opens text from `FIELD_HELP`;
  4. **Submit**:
     - exactly one button named "Create schedule" exists, and it is inside the Summary region;
     - submitting a valid once-email sends a `POST /api/schedules` body equal to `toCreateRequest(values)` for the same values (the summary changes nothing);
  5. **Sections**: the headings "Task type", "Task details", "Timing" and "Advanced" are present, in that order

### Implementation for User Story 3

- [X] T046 [US3] In `apps/web/src/shared/schedule-form/use-schedule-form.tsx` (research R9):
  - add `setAskedRule: (rule: { cronExpr: string; timezone: string } | null) => void` to `ScheduleFormSignals` (default no-op in the context default);
  - hold `askedRule` in `useState<{ cronExpr: string; timezone: string } | null>(null)` and return it from `useScheduleForm` as `askedRule`. This is client state (the debounced rule); the query result is **not** copied (Constitution IX);
  - keep `signals` memoized on `[mode]` only.

  The resolver `context` is unchanged
- [X] T047 [US3] In `apps/web/src/shared/schedule-form/components/CronPreview.tsx` (research R9):
  - extract and export the pure `previewStateFor(current: Rule, asked: Rule, answer: CronPreviewState): CronPreviewState`. It is the existing logic: the answer when `sameRule(current, asked)`; `loading` when the current rule has 5 fields; otherwise `idle`. `CronPreview` uses it;
  - publish `asked` through `signals.setAskedRule`, in an effect keyed on `asked.cronExpr` and `asked.timezone`, and set it to `null` on unmount, like `setCronRefusal`.

  **All rendered texts and the region name "Preview" are unchanged** (I-9). `TimingFields.test.tsx` must pass
- [X] T048 [P] [US3] Turn the task type choice in `apps/web/src/shared/schedule-form/components/TaskTypeFields.tsx` into cards (research R8):
  - a responsive grid (`grid-cols-1 sm:grid-cols-2`);
  - each card is the `<label>` around the existing visually hidden `<input type="radio" name="task-type">`, with the same `checked` and `onChange={() => choose(option)}`;
  - the card shows `TaskTypeIcon`, the name in an element with an id (`aria-labelledby`) and the description in an element with an id (`aria-describedby`);
  - **selected**: `border-primary ring-1 ring-primary` plus a `CircleCheck` icon;
  - **focus**: `has-[:focus-visible]:ring-2 ring-ring`;
  - **disabled** (push busy): `opacity-50 cursor-not-allowed`;
  - a new optional prop `part?: "choice" | "fields" | "all"` (default `"all"`): `"choice"` renders only the cards, `"fields"` only the chosen type's fields, and `"all"` both, exactly as in 005. The push simulator and the test harness keep the default.

  The legend text "Task type" stays, `sr-only` when the section heading already shows it. The type fields below are unchanged. Every 005 test using `getByRole("radio", { name: … })` must pass
- [X] T049 [P] [US3] Add help and examples to the shared timing and advanced fields (data-model §2.2, research R7):
  - in `apps/web/src/shared/schedule-form/components/TimingFields.tsx`:
    - Rule gets `help={FIELD_HELP.rule}`, and the hint becomes "minute hour day-of-month month day-of-week · e.g. 0 8 * * 1-5 (08:00 on weekdays)" (existing text kept first);
    - Timezone gets `help={FIELD_HELP.timezone}`;
    - the Once/Recurring radios become a segmented pair (same inputs, same labels "Once" / "Recurring");
  - in `apps/web/src/shared/schedule-form/components/AdvancedFields.tsx`: Max attempts and Timeout (ms) get `help={FIELD_HELP.maxAttempts}` and `help={FIELD_HELP.timeoutMs}`, and their hints append "· e.g. 3" and "· e.g. 20000 (20 s)". The Radix Collapsible behaviour and the trigger text "Advanced settings" are unchanged (I-7);
  - one alert style (FR-071), with texts unchanged:
    - in `TimingFields.tsx`, render the "This time has passed…" notice as `<Alert tone="warning" role="status">`;
    - in `CronPreview.tsx` (after T047), render the `invalid` body as `<Alert tone="error">` and the `unavailable` body as `<Alert tone="warning">`. Give them no role: the parent "Preview" region is already the polite live region (I-9)
- [X] T050 [P] [US3] Add example values to the free-text type fields (FR-043), **appending** to the existing hints or adding a hint where there is none. Labels and behaviour are unchanged:
  - `apps/web/src/shared/schedule-form/components/FileReadFields.tsx`: Path, "e.g. reports/daily.txt";
  - `FileImportFields.tsx`:
    - Dataset, "e.g. customers";
    - the upload area gets the hint "e.g. customers.csv or orders.json";
    - the upload `role="status"` message becomes `<Alert tone="info" role="status">`, same text (FR-071);
    - the upload error `<p role="alert">` becomes `<Alert tone="error" role="alert">`, with the same text: `{message}. No file from that selection was added.` (FR-071, I-18);
  - `EmailFields.tsx`: Subject, "e.g. Daily report"; Body, "Plain text or HTML"; Cc and Bcc, "Optional · e.g. cc@example.test";
  - `RecipientsField.tsx`: To, "e.g. ops@example.test";
  - `FormFillFields.tsx`:
    - Output shape, "e.g. { \"name\": \"string\" }";
    - above the field rows, one hint linked to every row's key input with `aria-describedby`: "Each field needs a key and a type · e.g. key customer, type text";
    - above the data rows, one hint: "A value for each key · e.g. customer = Ada".

  Replace any `text-neutral-400` on text with `text-muted-foreground`. Row labels such as "Key of field 2" and "Type of field 3" are unchanged
- [X] T051 [P] [US3] Create `apps/web/src/features/create-schedule/lib/summary.ts` with `summarizeForm(values, preview): FormSummary` per data-model §3.3. It uses `taskTypePresentation`, `formatInstant(localInputToIso(...))` and `groupDigits`; it is pure and never mutates. T044 must pass
- [X] T052 [P] [US3] Create `apps/web/src/features/create-schedule/components/FormSection.tsx` (props `number`, `title`, `description?`, `children`): a `Card` with a header holding a round number badge (`aria-hidden`), an `h2` title and an optional description
- [X] T053 [US3] Create `apps/web/src/features/create-schedule/components/ScheduleSummary.tsx` (props `askedRule`, `busy`, and `alerts: ReactNode`), per research R9:
  - read `useWatch()` values. Compute the preview state with `useCronPreview({ cronExpr: askedRule?.cronExpr ?? "", timezone: askedRule?.timezone ?? "", enabled: values.timing.kind === "cron" && askedRule !== null })`, which is the same query key as `CronPreview` and so a cache hit with no request. Then apply `previewStateFor(currentRule, askedRule, answer)`, where `currentRule` is the trimmed watched rule;
  - render a `<section aria-label="Summary">` card with `summarizeForm(values, state)`, in order:
    1. `alerts`;
    2. the type (icon, name, description);
    3. the timing (once text; or the rule in `code` + zone, then the status words "Working out the next runs…" / "Next runs unavailable" / "Rule not valid", or the description plus up to 3 `formatInstant` times);
    4. the advanced text;
    5. the submit `Button type="submit"` with the text `busy ? "Creating…" : "Create schedule"`, disabled while busy (same as 005);
  - none of these texts may equal the `CronPreview` texts (I-9);
  - the panel's heading, if it has one, is "Summary". No heading in the panel is named "Create schedule": `CreateSchedulePage.test.tsx` expects exactly one such heading, the page's `h1` (I-7);
  - the submit bar is `max-xl:sticky max-xl:bottom-0 max-xl:-mx-4 max-xl:border-t max-xl:bg-surface/95 max-xl:p-4 max-xl:backdrop-blur` (FR-044)
  - **Implementation note (2026-12-07):** below `xl` the summary follows the form, so a `sticky` bar only sticks once the summary itself is in view and does not keep the button reachable while the form scrolls. The bar is `max-xl:fixed max-xl:inset-x-0 max-xl:bottom-0` (offset by the sidebar at `md`) instead, and the page adds `max-xl:pb-24`. The button stays inside the Summary region (T045)
- [X] T054 [US3] Rework the body of `apps/web/src/features/create-schedule/pages/CreateSchedulePage.tsx` (contracts §4.2):
  - **Layout**: inside the existing `<form aria-label="Create schedule">`, a grid `xl:grid-cols-[minmax(0,1fr)_20rem] gap-6`.
  - **Left column**, four `FormSection`s:
    1. "Task type": `<TaskTypeFields part="choice" />` (T048);
    2. "Task details": `<TaskTypeFields part="fields" />`;
    3. "Timing": `TimingFields`;
    4. "Advanced": `AdvancedFields`.
  - **Right column**: `ScheduleSummary`, `xl:sticky xl:top-6 self-start`, with `askedRule` from `useScheduleForm`. Pass as `alerts` the existing three alerts, with the same roles and texts: the root refusal as `Alert tone="error" role="alert"` with the text "The system refused part of the request: …"; the conflict as `Alert tone="warning" role="alert"` plus "Start a new form"; and the failure `ErrorState`.
  - **Remove** the old bottom submit row; the summary's button is now the **only** submit.
  - **Unchanged**: `onValid`, `startNewForm`, the leave guard, the dialog and the toast.

  T045 and `CreateSchedulePage.test.tsx` must pass
- [X] T055 [US3] Story checkpoint: run `pnpm exec vitest run --project web apps/web/src/features/create-schedule apps/web/src/shared/schedule-form apps/web/src/features/push-simulator` (the shared form must not break the simulator). Then quickstart §3 d at 1,440 px and 390 px (sticky Create schedule)

**Checkpoint**: US1–US3 (all P1 stories) work independently.

---

## Phase 6: User Story 4: inspect and control a schedule on a two-column detail screen (Priority: P2)

**Goal**: a header with type icon, title, status badge, copyable id, live indicator and
tooltipped lifecycle actions; a row of key figures; runs in the main column and definition +
input in a side column on wide screens.

**Independent test**: quickstart §3 f. Open an active, a paused, a completed and an unknown
schedule. Pause, resume and cancel; page through runs. Behaviour is as in 005, and
`ScheduleDetailPage.test.tsx` is unchanged and green.

### Tests for User Story 4

- [X] T056 [P] [US4] Write `apps/web/src/features/schedule-detail/lib/key-figures.test.ts` (new) for `keyFigures(schedule, runsTotal, now)` (data-model §3.4):
  - **next run**: `nextRunAt` 5 min after `now` → "in 5 min" with `iso`; `null` → "No upcoming run";
  - **last run**: `latestRuns[0].status = "failed"` → status `failed`; empty → "No run yet";
  - **runs**: `runsTotal` 1 → "1 run", 12 → "12 runs", `undefined` → loading;
  - **retry**: `maxAttempts 5`, `timeoutMs 20000` → "5 attempts · 20 s timeout";
  - **invariant**: no returned text equals `"5"`, `"20 000 ms"` or the schedule id
- [X] T057 [P] [US4] Write `apps/web/src/features/schedule-detail/ScheduleDetailPage.redesign.test.tsx` (new). Use `renderRoutes(routes, \`/schedules/${uuid(5)}\`)` and `routeFetch` with `detail({ maxAttempts: 5, timeoutMs: 20000, latestRuns: [runSummary({ status: "success" })] })` and a runs page of total 3 (contracts §4.3). Assert:
  1. a `group` named "Key figures" contains "3 runs", "5 attempts · 20 s timeout" and a badge "Success";
  2. the `header` contains an `svg[aria-hidden="true"]` (type icon), the text "Up to date" and the buttons Pause and Cancel;
  3. after focusing Pause (`user.tab()`), `await findByRole("tooltip")` has text "Stop planning new runs until resumed"; the same for Cancel with "End this schedule for good; pending runs are cancelled". Never query tooltip text with `getByText`;
  4. the Runs card (heading "Runs") and the Definition card (heading "Definition") are both in the document without any click;
  5. on an unknown id (`404 SCHEDULE_NOT_FOUND`): the text "Schedule not found" and a link "Back to schedules", whose title and link share a parent (I-3 pattern);
  6. `getAllByRole("definition", { name: "Next run" })` has length **1** (the definition card's row; key figures add none)

### Implementation for User Story 4

- [X] T058 [P] [US4] Create `apps/web/src/features/schedule-detail/lib/key-figures.ts` with `keyFigures(schedule, runsTotal, now)` per data-model §3.4, using `formatRelative` and plain-number formatting of `timeoutMs / 1000` (one decimal only when not whole). T056 must pass
- [X] T059 [US4] Create `apps/web/src/features/schedule-detail/components/KeyFigures.tsx` (props `schedule`, `runsTotal`):
  - a `div role="group" aria-label="Key figures"`, as a grid of four `Stat`s (`grid-cols-2 lg:grid-cols-4`), from `keyFigures(schedule, runsTotal, useNow(30_000))`;
  - **next run**: `RelativeTime` when an ISO exists;
  - **last run**: `StatusBadge kind="run"` or "No run yet";
  - **runs**: a `Skeleton` while loading;
  - it must be rendered **outside** any `<header>` element;
  - no element in it has the role `definition` or `term` (it uses `Stat`, T017); the labels "Next run" and "Last run" are plain text
- [X] T060 [P] [US4] Add tooltips to `apps/web/src/features/schedule-detail/components/LifecycleActions.tsx`: wrap each button in `Tooltip` / `TooltipTrigger asChild` / `TooltipContent`, with the texts of research R10. For Cancel, nest `TooltipTrigger asChild` around `AlertDialogTrigger asChild` around the `Button`. Button names, `disabled`, the dialog texts and the actions are unchanged (I-10)
- [X] T061 [US4] Extend `apps/web/src/features/schedule-detail/components/ScheduleHeader.tsx` (contracts §4.3):
  - a new optional prop `live?: ReactNode`;
  - `TaskTypeIcon` in a rounded `bg-surface-muted` tile before the `h1`;
  - the id row keeps `font-mono` + `CopyButton` (`break-all`);
  - render `live` in the id row;
  - keep the root element a `<header>`, and keep `StatusBadge` as the only status text in it (I-10)
- [X] T062 [P] [US4] Restyle the detail cards, with no text or behaviour change:
  - `apps/web/src/features/schedule-detail/components/DefinitionCard.tsx`: `dt` in `text-muted-foreground`; `none` uses `text-muted-foreground`; long values `break-words`; the label column narrows to `8rem` inside the side column;
  - `RunsTable.tsx`, `AttemptsTable.tsx`, `ResultViewer.tsx`, `PayloadView.tsx`: token classes; no `text-neutral-400` on text; long paths and keys `break-all`
- [X] T063 [US4] Rework `apps/web/src/features/schedule-detail/pages/ScheduleDetailPage.tsx` (research R10):
  - **Not found**: `EmptyState` (icon `SearchX`, title "Schedule not found", description "There is no schedule with this id.", action: the existing `Link` "Back to schedules").
  - **Loading**: a shaped skeleton (header bar, a 4-tile row, a two-column block).
  - **Loaded**, inside the existing stale wrapper (`data-stale`, `opacity-60`, "Last updated …"):
    - `ScheduleHeader`, with `actions` = `LifecycleActions` and `live` = the existing polite `p` ("Updating every few seconds" / "Up to date"), moved from below the header, so there is still exactly one;
    - then `KeyFigures` with `runs.data?.total`;
    - then a grid `xl:grid-cols-[minmax(0,1fr)_22rem] gap-6`: the Runs card on the left, and `DefinitionCard` on the right with `xl:sticky xl:top-6 self-start`.
  - **Unchanged**: all hooks, the stale and error logic, and the pagination `setSearchParams`. T057 and `ScheduleDetailPage.test.tsx` (including `header span` selectors and unique `getByText`) must pass
- [X] T064 [US4] Story checkpoint: run `pnpm exec vitest run --project web apps/web/src/features/schedule-detail`, then quickstart §3 f

**Checkpoint**: US1–US4 work independently.

---

## Phase 7: User Story 5: run the push simulator with configuration and results side by side (Priority: P3)

**Goal**: an idempotency callout; configuration (step 1 request; step 2 payload and timing,
collapsed) on the left; results (figures, an expected outcome with a pass/fail mark, the
table) on the right.

**Independent test**: quickstart §3 g. Send 5 pushes sequentially and in parallel, with the
same key and after New key. The results and summary values match 005, and
`PushSimulatorPage.test.tsx` is unchanged and green.

### Tests for User Story 5

- [X] T065 [P] [US5] Write `apps/web/src/features/push-simulator/lib/simulation.figures.test.ts` (new) for `resultFigures(summary)` (data-model §3.5):
  - a held summary of 5 (1 created, 4 replayed) → `errors 0`, `expected "Expected: 1 created, 4 replayed"`, `passed true`;
  - 2 conflict + 1 error → `errors 3`, `conflicts 2`, `passed` = `guaranteeHeld` of that summary (false);
  - built with the existing `summarize()`, so the figures follow its output
- [X] T066 [P] [US5] Write `apps/web/src/features/push-simulator/PushSimulatorPage.redesign.test.tsx` (new). Use the same render and fetch approach as `PushSimulatorPage.test.tsx`, copying helpers into the new file and not importing from the old test (contracts §4.4). Assert:
  1. a `status` element containing "several pushes that share one key must create one schedule";
  2. the button with name `/^Payload and timing/` (a regex: the trigger's summary line is part of its accessible name) has `aria-expanded="false"`, and its panel has `data-state="closed"`;
  3. clearing Subject and clicking Send gives `aria-expanded="true"` (opened by the error);
  4. before any send, the text "No pushes sent yet";
  5. **held run**: after 5 sequential held pushes, the figures read Sent 5, Created 1, Replayed 4, Errors 0, plus the texts "Passed" and "Expected: 1 created, 4 replayed";
  6. **not-held run**: with a stub answering two different schedule ids, the text "Not passed" is shown;
  7. **past once time** (research R5, contracts §4.4): with fake timers, advance the system time past the prefilled once time (and past one `useNow` tick). The trigger's name then contains "time has passed", and it still has `aria-expanded="false"`

### Implementation for User Story 5

- [X] T067 [P] [US5] Add `resultFigures(summary)` to `apps/web/src/features/push-simulator/lib/simulation.ts` per data-model §3.5, additively. `summarize`, `verdictOf` and `deriveOutcome` are untouched. T065 and `simulation.test.ts` must pass
- [X] T068 [P] [US5] Restyle `apps/web/src/features/push-simulator/components/SimulatorControls.tsx` as **step 1, "Request"**:
  - a heading with a number badge;
  - the key field with `help={FIELD_HELP.idempotencyKey}` and the existing hint plus "· e.g. order-42";
  - Source with `help={FIELD_HELP.source}` and "· e.g. erp";
  - Count and Mode on one row (`sm:grid-cols-2`).

  Labels, "New key", the radios, `disabled={busy}` and the values are unchanged (I-13)
- [X] T069 [US5] Extend `apps/web/src/features/push-simulator/components/SimulationSummary.tsx` (research R11):
  - above the existing content, a `grid-cols-2 sm:grid-cols-4` of `Stat`s (Sent, Created, Replayed, Errors, with the caption "incl. k conflicts" when `k > 0`) from `resultFigures(summary)`;
  - when not `pending`, an expected-outcome row: `CircleCheck` + "Passed" (success tone) or `CircleX` + "Not passed" (danger tone), then the `expected` text;
  - keep the existing 005 count line and the `verdictOf` paragraph **as separate elements with identical text** (I-15), and keep `role="status" aria-live="polite"` on the wrapper
- [X] T070 [P] [US5] Restyle `apps/web/src/features/push-simulator/components/ResultsTable.tsx` with tokens: correlation id and key cells `truncate` with `title`. The table name "Push results", the columns, the link and the order are unchanged
- [X] T071 [US5] Rework the body of `apps/web/src/features/push-simulator/pages/PushSimulatorPage.tsx` (contracts §4.4):
  - **Callout**: under `PageHeader`, `Alert tone="info" role="status"` titled "Idempotent push", with the text of contracts §4.4.
  - **Layout**: a grid `xl:grid-cols-2 gap-6`.
  - **Left**, the existing `<form aria-label="Push simulator">` in a Card:
    - `SimulatorControls` (step 1);
    - a `Disclosure` "Payload and timing", with step number 2, holding `TaskTypeFields`, `TimingFields` and `AdvancedFields`:
      - its `summary` is a one-line restatement: `taskTypeLabel(type)` · "once, " + `formatRelative` of the once time (or "once, time has passed" when `onceTimeIsPast(…)` holds), or the cron rule. Use `useWatch` and `useNow`;
      - `forceOpen` while `form.formState.errors` has any of `type`, `payload`, `timing` or `advanced` (FR-061, research R5). A past once time does **not** force it open;
      - the user open state is local `useState(false)`;
    - the existing Send button.
  - **Right**: a Card "Results". Before any answer, `EmptyState` (icon `Send`, title "No pushes sent yet", description "Results appear here as answers arrive."); otherwise `SimulationSummary`, then `ResultsTable`.
  - **Unchanged**: `prefill`, `useScheduleForm`, `onValid`, `usePushSimulation`, `busy` and `setKey`.

  T066 and `PushSimulatorPage.test.tsx` must pass
- [X] T072 [US5] Story checkpoint: run `pnpm exec vitest run --project web apps/web/src/features/push-simulator`, then quickstart §3 g (Mailpit catches the demo email)

**Checkpoint**: all five stories work independently.

---

## Phase 8: Polish and cross-cutting concerns

- [X] T073 [P] Audit the colours and motion with these searches, and fix every hit outside `apps/web/src/index.css` and `apps/web/src/shared/ui/`:
  - raw palette classes in screen code: `rg -n "\b(text|bg|border|ring)-(neutral|red|amber|emerald|sky)-\d" apps/web/src/app apps/web/src/features apps/web/src/shared/schedule-form`;
  - motion: `rg -n "animate-(spin|pulse|ping)" apps/web/src` must show only `motion-safe:` uses
- [X] T074 [P] Check long values and narrow widths (spec edge cases, SC-005):
  - in the browser at 360 px, look at a schedule with a 200-character source, file path and idempotency key, on the list, detail, create summary and push results;
  - fix any overflow with `break-words`, `break-all` or `truncate` + `title` in the component concerned;
  - no horizontal page scroll anywhere
- [X] T075 [P] Update the "Dashboard" section of `README.md`: one or two sentences on the left sidebar (overlay on small screens), the light theme and the in-screen help. No API section changes
- [X] T076 Run the full gates:
  - `pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test && pnpm build`, with both engines' contract suites included;
  - `pnpm exec vitest list --project web` contains every line of `specs/006-ui-design/baseline-tests.txt`;
  - `git diff main -- apps/web/package.json` is empty;
  - `git diff main --stat` shows no change to any pre-existing `*.test.ts(x)` file or to `apps/web/src/test/`;
  - then delete `specs/006-ui-design/baseline-tests.txt`.

  Fix causes; never weaken tests, lint or architecture rules
- [X] T077 Run `docker compose up --build` and confirm all six services are healthy, then `SCHEDULER_ENGINE=db docker compose up --build`
- [X] T078 Run quickstart §2 (request parity) against the HAR from T004. Result: identical method, path, query, Idempotency-Key presence and order on all 7 steps; polling identical (one wake per due run, no 3 s polling since runs finish in time). Recorded as CDP request logs, not HAR, kept outside the repo. The user-triggered calls, their order, the `Idempotency-Key` presence and the polling cadence are identical, with one `cron-preview` per typing pause. Record the result for the PR
- [ ] T079 Run the quickstart §3 manual walkthrough a–l on the compose stack (a–c on both engines), including the axe DevTools / Lighthouse scan (0 serious or critical issues per screen), keyboard-only use, reduced motion and a Vietnamese browser language. Record pass/fail, browser and date for the PR description
  - **Result (2026-12-07, headless Chrome 158.0.8127.89 via the DevTools protocol, axe-core 4.14.1)**: a, b, c, f, g, h, i, j, k, l pass on bullmq (dev build) and a, b, c, f, g, j on db (compose build). Fixed on the way: toasts covered the header actions (moved bottom-right); muted text 4.34:1 on surface-muted (token darkened); no h1 on detail not-found.
  - **Still open, needs a person**: d's "first-time reader creates a recurring File import in under 2 minutes", e (help comprehension with someone new), and the greyscale look of j.
  - **Open spec conflict**: g "change Subject, send 2 → Not passed" (quickstart) vs `passed = guaranteeHeld` (data-model §3.5); the build shows Passed, matching the 005 verdict "Idempotency held: no schedule created".
- [ ] T080 Set `specs/006-ui-design/spec.md` **Status** to `Implemented`

---

## Dependencies and execution order

### Phase dependencies

- **Setup (Phase 1)**: T001 is a hard gate; if it fails, stop. T002 → T003 → T004.
- **Foundational (Phase 2)**: depends on Setup and **blocks every story**.
  - Tests T005–T008 are written first.
  - T009 needs T005; T010 needs T006; T011 comes before T012–T014.
  - T015 → T020; T009 → T021; T010 → T022; T020 → T023.
  - T024 closes the phase.
- **US1 (Phase 3)**: needs Phase 2. T025 first; T026 → T027; then T028–T033 in parallel; T034 last.
- **US2 (Phase 4)**, **US3 (Phase 5)**, **US4 (Phase 6)**, **US5 (Phase 7)**: each needs Phase 2.
  - Each edits a page file that US1 also touches (T030–T033), so run US1 first, or rebase onto it.
  - Otherwise the stories are independent.
- **Polish (Phase 8)**: after every story that is meant to ship. T076 → T077 → T078 → T079 → T080.

### Cross-story file touch points (sequential, not parallel)

| File | Tasks |
|---|---|
| `SchedulesListPage.tsx` | T030 (US1) → T042 (US2) |
| `CreateSchedulePage.tsx` | T031 (US1) → T054 (US3) |
| `ScheduleHeader.tsx` | T032 (US1) → T061 (US4) |
| `PushSimulatorPage.tsx` | T033 (US1) → T071 (US5) |
| `TaskTypeFields.tsx`, `TimingFields.tsx`, `AdvancedFields.tsx` | US3 (T048–T049) also changes the push simulator. Run US3 before US5, and run the push tests at T055. T054 depends on T048 (`part` prop) |
| `field.tsx` | T023 (foundation) only; stories pass the `help` prop |

### Within each story

The tests come first and fail. Then the pure `lib/` modules, then the components, then the page
wiring, then the checkpoint, which runs both the story's new tests and its unchanged 005 tests.

## Parallel opportunities

- **Phase 2**: T005, T006, T007 and T008 together. Then T010, T012, T013, T015, T016, T017, T018 and T019 together (different files). Then T020, T021 and T022.
- **US1**: T028, T029, T030, T031, T032 and T033 together, after T027.
- **US2**: T035 ∥ T036; then T038 ∥ T039 after T037.
- **US3**: T044 ∥ T045; then T048, T049, T050, T051 and T052 together.
- **US4**: T056 ∥ T057; then T058 ∥ T060 ∥ T062.
- **US5**: T065 ∥ T066; then T067 ∥ T068 ∥ T070.
- **Polish**: T073, T074 and T075 together.

### Parallel example: User Story 2

```text
Task: "Write filter-chips.test.ts (T035)"
Task: "Write SchedulesListPage.redesign.test.tsx (T036)"
# after T037:
Task: "Create StatusToggle.tsx (T038)"
Task: "Create FilterChips.tsx (T039)"
```

### Parallel example: User Story 3

```text
Task: "Write summary.test.ts (T044)"
Task: "Write CreateSchedulePage.redesign.test.tsx (T045)"
# then, in parallel:
Task: "Task type cards in TaskTypeFields.tsx (T048)"
Task: "Help + examples in TimingFields.tsx / AdvancedFields.tsx (T049)"
Task: "Examples in the type field components (T050)"
Task: "summarizeForm in lib/summary.ts (T051)"
Task: "FormSection.tsx (T052)"
```

---

## Implementation strategy

### MVP first (User Story 1)

1. Phase 1 (gate, branch, baselines).
2. Phase 2 (tokens, primitives, shared components). The whole dashboard already looks new.
3. Phase 3 (shell + page headers).
4. **Stop and validate**: all 005 tests are green and quickstart §3 a–b passes. This is a
   shippable increment.

### Incremental delivery

1. Add US2 (list) → validate → commit.
2. Add US3 (create) → validate, including the push tests, because the form is shared.
3. Add US4 (detail) → validate.
4. Add US5 (push) → validate.
5. Polish → full gates, compose, request parity, the manual walkthrough.

Each story leaves every 005 test green. A red 005 test means a component broke an invariant,
not that the test needs updating.

---

## Notes

- **Edits to existing files**:
  - Allowed: the files listed in plan.md → Project Structure.
  - Not allowed: `apps/web/src/services/*`, `query-keys.ts`, hooks under `features/*/hooks/`, `list-params.ts`, `resolver.ts`, `to-request.ts`, `form-values.ts` and `issue-paths.ts`. These hold the 005 logic the spec preserves.
  - If one of them seems to need a change, stop and raise it as a spec or plan correction.
- **The three exceptions to "no logic file changes"**, all presentation plumbing named in the plan:
  - `use-schedule-form.tsx` (T046, `askedRule` / `setAskedRule`);
  - `CronPreview.tsx` (T047, exports `previewStateFor` and publishes `askedRule`);
  - `time.ts` (T009, locale + `formatRelative`).
- **Tests for collapsed panels**: jsdom applies no stylesheet, so the 005 tests still reach
  controls inside CSS-collapsed panels. T007, T036 and T066 assert the collapsed state itself
  through `aria-expanded` and `data-state` (research R5).
- **Commits**: commit after each task or logical group, using Conventional Commits.
