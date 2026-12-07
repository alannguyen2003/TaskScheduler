# Implementation Plan: Dashboard UI Redesign

**Branch**: `006-ui-design` | **Date**: 2026-12-06 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/006-ui-design/spec.md`

## Summary

A presentation-only redesign of the 005 operator dashboard in **`apps/web`**. It adds:
- a **left sidebar shell**: one `<aside>` that becomes an off-canvas overlay below 768 px;
- a **white theme** built from one set of Tailwind v4 `@theme` tokens;
- page headers with breadcrumbs;
- **status buttons, filter chips and a "More filters" panel** on the list;
- a **sectioned create form** with type cards, help popovers and a live summary panel;
- a **two-column detail** with key figures;
- a **side-by-side push simulator** with result figures and a pass/fail line.

Data fetching, validation, request building, routing, refresh rules, browser storage and the
HTTP contract are unchanged (FR-001, FR-002).

The binding constraint is **SC-001: every existing test passes unchanged**. Research R1 turns
the 005 test queries into design rules. Examples:
- one "Schedules" link;
- one "Clear filters" button while results show;
- radio names unchanged;
- key figures that never repeat definition text;
- collapsed panels that keep their controls mounted.

No dependency, package, endpoint or schema is added. All decisions are in
[research.md](./research.md) (R1–R14).

## Technical Context

**Language/Version**: TypeScript 6.0 (strict), React 19 in the browser. Unchanged.

**Primary Dependencies**: unchanged. The work uses what `apps/web` already has:
- Tailwind CSS 4 (`@theme` tokens);
- `radix-ui` 1.x: Popover, Tooltip, Collapsible, AlertDialog, all already in the umbrella
  package;
- `lucide-react` 1.84.0 (icon names checked: data-model §1.3, §2.1, §3.6);
- `class-variance-authority`, `clsx`, `tailwind-merge`;
- TanStack Query and Table, React Hook Form, React Router 8, sonner.

**No new dependency** (spec assumption): no date library, no axe runner, no web font.

**Storage**: N/A. No table, column, migration or browser storage.

**Testing**: the Vitest `web` project (jsdom, Testing Library, user-event, fake timers).
- **Unchanged**: every 005 test.
- **New**:
  - unit tests for the pure view models (`formatRelative`, `filterChips`, `summarizeForm`,
    `keyFigures`, `resultFigures`);
  - component tests for the shell, list, create, detail and push structure
    (contracts/web-ui-delta.md §2–§4).
- **Manual** ([quickstart.md](./quickstart.md) §3), for what jsdom cannot check: layout,
  contrast, reduced motion, and the axe DevTools / Lighthouse scan.

**Target Platform**: evergreen desktop and mobile browsers, **360 px to 1,920 px** wide (005
targeted ≥ 1,280 px). Served by nginx in compose and Vite in dev.

**Project Type**: web application (the existing monorepo; only `apps/web` changes).

**Performance Goals**:
- **Request parity**: the same requests and polling cadence as 005 (SC-002).
- **Timers**: one `useNow(30_000)` per table, not one timer per cell. Re-renders cost no
  requests.
- **No layout shift on load**: skeletons are shaped like the content (FR-070).

**Constraints**:
- **Imports and calls**: `apps/web` imports only `@sta/contracts` (`lint:arch`), and no
  component calls `fetch`.
- **005 tests**: no 005 test file is changed.
- **Accessible names**: the names from 005 are kept (contracts/web-ui-delta.md §1).
- **Colour use**: WCAG 2.1 AA contrast, and colour is never the only cue.
- **Language and time**: English only. Dates are formatted with locale `"en"` in the browser
  zone (R13).
- **Rendering**: no `dangerouslySetInnerHTML` or `srcDoc` (the 005 lint guard stays).

**Scale/Scope**:
- 4 screens + not-found, 1 shell;
- about 9 new shared UI components (page header, alert, empty state, disclosure, help tip,
  relative time, stat, task type icon, popover). Loading placeholders are composed by each
  screen from the existing `Skeleton` (contracts §3);
- about 6 new feature components (status toggle, filter chips, create summary, form section,
  key figures, result figures);
- 5 pure view-model modules;
- 2 static lookups.

No NEEDS CLARIFICATION items remain.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | How this plan complies | Pre | Post |
|---|---|---|---|---|
| I | Clean Architecture | Only `apps/web` changes. It still imports only `@sta/contracts` from the workspace (`web-only-contracts`). No backend package is touched. `lint:arch` is unchanged and must stay green | ✅ | ✅ |
| II | Ports and Adapters | No backend code. The web keeps the single http client and per-resource services. No component calls `fetch` | ✅ | ✅ |
| III | PostgreSQL Is the Source of Truth | No persisted or browser-stored state is added. UI state (sidebar open, disclosures) is in memory and not in the address (data-model §4) | ✅ | ✅ |
| IV | Interchangeable Engines | No engine code. The walkthrough runs on both engines (quickstart §3). The engine contract suites stay in `pnpm test` | ✅ | ✅ |
| V | Test-First Where It Matters | New pure view models have unit tests written first. New structure has component tests. Every 005 test stays unchanged (SC-001). No test, lint or architecture rule is weakened. R5 states openly why the existing tests still find controls inside CSS-collapsed panels, and adds tests for the collapsed state itself | ✅ | ✅ |
| VI | Observability and Error Discipline | Error presentation keeps the message, code, correlation id and Retry, and the 005 alert roles (I-18). Only the styling changes (`Alert`) | ✅ | ✅ |
| VII | Safety | Schedule content is still rendered as text only. The lint ban on `dangerouslySetInnerHTML` and `srcDoc` stays. No secrets and no configuration | ✅ | ✅ |
| VIII | Simplicity | No new dependency, package, endpoint, table or config variable. Rejected on purpose: date-fns, axe/vitest-axe, Playwright, a web font, a theme library, a second mobile nav, ARIA tabs. The ideas that would add logic stay out of scope (spec assumptions) | ✅ | ✅ |
| IX | Frontend Discipline | Feature folders are kept. New code moves to `shared/` only when two or more features use it (page header, alert, empty state, disclosure, help tip, relative time, stat, presentation lookups). Query keys, invalidation, polling (non-terminal + due + visible tab) and the `enabled` gating are unchanged. No effect-based fetching. The summary reads the same cached preview query through the shared debounced rule, with no new request and no copy of server state outside TanStack Query (R9). Times are shown in the browser zone | ✅ | ✅ |
| — | Tech and Ops constraints | The stack is unchanged: Tailwind and shadcn/ui primitives already in use. Compose is unchanged and stays healthy. No migration. No endpoint change, so OpenAPI, README API section and Bruno stay as they are. The README gets a short note on the UI under "Dashboard" | ✅ | ✅ |
| — | Workflow gates | A layer is stated for every unit (Project Structure). Next come `/speckit-tasks` and `/speckit-analyze` | ✅ | ✅ |

**Result**: PASS (pre-research) and PASS (post-design). There are no violations, so Complexity
Tracking is empty.

### Notes

- **Spec assumption: 005 closed first.** 005 T085 (manual walkthrough) and T086 (Status →
  Implemented) are still open in `specs/005-web-dashboard/tasks.md`. The first 006 task checks
  them, and work stops if they are open.
- **Test-stability approach (R1, R5).** The 005 tests use the list's More-filters controls
  and the push simulator's payload fields without opening their panels.
  - Those panels are hidden with CSS while closed. jsdom applies no stylesheet, so the
    unchanged tests keep exercising the controls.
  - New tests assert the closed and open state through `aria-expanded` and `data-state`.
  - Advanced keeps its Radix unmounting, because its tests assert it.
  - This is a deliberate reading of SC-001, recorded here so `/speckit-analyze` and reviewers
    can challenge it.
- **Small presentation changes inside 005 code**, all without behaviour change:
  - `time.ts` pins the Intl locale to `"en"` (R13) and gains `formatRelative`;
  - `ScheduleFormSignals` gains `setAskedRule`, and `useScheduleForm` returns `askedRule`: the
    debounced rule the preview asked about, which is client state (R9). The resolver context is
    unchanged. `CronPreview` exports the pure `previewStateFor`;
  - `Field` gains an optional `help` prop (R7);
  - `SORTS` moves from `FiltersBar.tsx` to `filter-chips.ts` (data-model §3.1);
  - `NAV` moves from `layout.tsx` to `navigation.ts`, with the same `isActive` rules
    (data-model §3.6).
- **Branch**: the working tree is on `main`, and `006-ui-design` does not exist yet. After the
  005 gate (T001), T002 creates it from `main`, and T003 captures the test baseline
  (quickstart §0).
- **Breakpoints**: "tablet-size" is read as 768 px (`md`), and two-column layouts start at
  1,280 px (`xl`) (R3, data-model §1.2).

## Project Structure

### Documentation (this feature)

```text
specs/006-ui-design/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R14
├── data-model.md        # Phase 1: tokens, presentation lookups, derived view models, UI states
├── quickstart.md        # Phase 1: automated gates, request parity, manual walkthrough
├── contracts/
│   └── web-ui-delta.md  # preserved invariants (I-1…I-18) + new shell/screen structure
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks; not created here)
```

### Source Code (repository root)

Every entry is in **`apps/web`**. Its layer is the **web app**, which imports only
`@sta/contracts`. Only new or changed files are listed. No file in `packages/*`, `apps/api` or
`apps/worker` changes.

```text
apps/web/src/
  index.css                                   # @theme tokens, base styles, reduced-motion rule (R2, R14)
  app/
    layout.tsx                                # shell: skip link, topbar (< md), aside + nav + readiness, backdrop, main (R3)
    navigation.ts                             # NAV items: group, icon, isActive (moved, rules unchanged)
    router.tsx                                # NotFound → PageHeader + EmptyState (routes unchanged)
    shell.test.tsx                            # NEW: overlay, Escape, focus return, groups (I-1 on every route)
  shared/
    ui/
      page-header.tsx, alert.tsx, empty-state.tsx, disclosure.tsx, help-tip.tsx,
      relative-time.tsx, stat.tsx, task-type-icon.tsx                    # NEW (R6, R7, R12)
      popover.tsx                                                        # NEW: shadcn wrapper over radix-ui Popover
      button.tsx, badge.tsx, card.tsx, input.tsx, select.tsx, textarea.tsx, checkbox.tsx,
      table.tsx, tooltip.tsx, dialog.tsx, alert-dialog.tsx, label.tsx, skeleton.tsx,
      code-block.tsx, copy-button.tsx, pagination.tsx                    # restyled with tokens (same APIs)
      status-badge.tsx                                                   # + tone icon (FR-014)
      error-state.tsx                                                    # rebuilt on Alert, same texts and role
      ui-006.test.tsx                                                    # NEW: disclosure, help tip, relative time, empty state
    lib/
      time.ts                                 # + formatRelative; Intl locale "en" (R13)
      time.relative.test.ts                   # NEW: formatRelative + English locale (005 time.test.ts untouched)
      presentation.ts (+ test)                # NEW: task type presentation, field help (data-model §2)
    schedule-form/
      use-schedule-form.tsx                   # + askedRule / setAskedRule (R9)
      components/field.tsx                    # + optional help { term, text } prop, rendered beside the label (R7)
      components/field-help.test.tsx          # NEW
      components/TaskTypeFields.tsx           # type cards; native radios, aria-labelledby/-describedby (R8);
                                              #   optional part="choice"|"fields"|"all" (default all = 005 output)
      components/CronPreview.tsx              # publishes askedRule, exports previewStateFor; invalid/unavailable as Alert; texts unchanged (I-9)
      components/TimingFields.tsx, AdvancedFields.tsx, EmailFields.tsx, FileReadFields.tsx,
                 FileImportFields.tsx, FormFillFields.tsx, RecipientsField.tsx   # help + examples, restyled
  features/
    schedules-list/
      pages/SchedulesListPage.tsx             # PageHeader, toggle group, filter row, chips, table card, empty states
      components/StatusToggle.tsx             # NEW (R4)
      components/FilterChips.tsx              # NEW (data-model §3.1)
      components/FiltersBar.tsx               # primary row + More filters disclosure (R5)
      components/SchedulesTable.tsx           # icons, RelativeTime, taller rows (columns unchanged)
      lib/filter-chips.ts (+ test)            # NEW: filterChips, moreFiltersCount, SORTS
      SchedulesListPage.redesign.test.tsx     # NEW (contracts §4.1)
    create-schedule/
      pages/CreateSchedulePage.tsx            # PageHeader, numbered sections, two-column grid, summary panel
      components/FormSection.tsx              # NEW: numbered card section
      components/ScheduleSummary.tsx          # NEW (R9)
      lib/summary.ts (+ test)                 # NEW: summarizeForm
      CreateSchedulePage.redesign.test.tsx    # NEW (contracts §4.2)
    schedule-detail/
      pages/ScheduleDetailPage.tsx            # header, key figures, xl two columns, EmptyState not-found
      components/ScheduleHeader.tsx           # breadcrumb, icon, live text, tooltips (I-10)
      components/LifecycleActions.tsx         # + tooltips; dialog unchanged
      components/KeyFigures.tsx               # NEW (R10)
      components/DefinitionCard.tsx, RunsTable.tsx, AttemptsTable.tsx, ResultViewer.tsx, PayloadView.tsx  # restyled
      lib/key-figures.ts (+ test)             # NEW
      ScheduleDetailPage.redesign.test.tsx    # NEW (contracts §4.3)
    push-simulator/
      pages/PushSimulatorPage.tsx             # PageHeader, info Alert, two columns, step 2 disclosure (R11)
      components/SimulatorControls.tsx        # step 1 + help
      components/SimulationSummary.tsx        # + Stat figures + expected/pass line; 005 line and verdict kept (I-15)
      components/ResultsTable.tsx             # restyled
      lib/simulation.ts                       # + resultFigures (additive)
      lib/simulation.figures.test.ts          # NEW (005 simulation.test.ts untouched)
      PushSimulatorPage.redesign.test.tsx     # NEW (contracts §4.4)
    system-status/
      components/ReadinessIndicator.tsx       # sidebar footer layout; texts and behaviour unchanged (I-16)

README.md                                     # "Dashboard" section: a sentence on the sidebar and the light theme
```

**Structure Decision**: this is the existing monorepo and the existing `apps/web` layout from
005. Components go into the feature folder that uses them, and into `shared/` only when two or
more features use them (Constitution IX). No new package, app or workspace.

## Phase outputs

- **Phase 0**: [research.md](./research.md). All unknowns are resolved (R1–R14).
- **Phase 1**:
  - [data-model.md](./data-model.md);
  - [contracts/web-ui-delta.md](./contracts/web-ui-delta.md);
  - [quickstart.md](./quickstart.md).
- **Agent context**: no Spec Kit agent-context script is installed. The "Commands" section of
  CLAUDE.md is unchanged, because no scripts are added.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations. This section is intentionally empty.
