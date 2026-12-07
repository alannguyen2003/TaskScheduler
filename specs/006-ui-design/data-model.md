# Data Model: Dashboard UI Redesign

**Feature**: 006-ui-design | **Date**: 2026-12-06

**No persisted data changes.** No table, column, migration, contracts schema, request, query
key or browser storage is added or changed (FR-002).

This document describes:
- the **design tokens**;
- two **static presentation lookups**;
- the **derived view models**. Each is a pure function of data the 005 screens already hold.

All of it lives in **`apps/web`** (layer: web app).

---

## 1. Design tokens (`src/index.css`, Tailwind v4 `@theme`)

Semantic names, used by every screen through Tailwind utilities (FR-011). Values are a
starting point. Contrast ratios are approximate, against white unless noted, and every text
pair meets WCAG 2.1 AA (FR-012). The ratios are rechecked in the browser audit
([quickstart.md](./quickstart.md) §3).

### 1.1 Colours

| Token | Value | Used for | Contrast |
|---|---|---|---|
| `--color-background` | `#fafafa` | page background behind cards | — |
| `--color-surface` | `#ffffff` | cards, sidebar, inputs, table | — |
| `--color-surface-muted` | `#f5f5f5` | table header, code blocks, hover rows, current nav item | — |
| `--color-border` | `#e5e5e5` | card, input and table borders | (decorative) |
| `--color-border-strong` | `#8f8f8f` | input, select, checkbox and chip borders (UI boundaries, WCAG 1.4.11) | 3.2:1 |
| `--color-foreground` | `#171717` | body text, headings | 17.9:1 |
| `--color-muted-foreground` | `#6b6b6b` | descriptions, hints, captions, "—", table headers | 5.33:1 (5.11:1 on background, 4.89:1 on surface-muted) |
| `--color-primary` | `#171717` | primary buttons, current nav bar, selected card border | — |
| `--color-primary-foreground` | `#ffffff` | text on primary | 17.9:1 |
| `--color-ring` | `#171717` | focus ring (2 px + 2 px white offset) | ≥ 3:1 vs white and background |
| `--color-success-{bg,border,fg}` | `#ecfdf5`, `#a7f3d0`, `#065f46` | success badges, figures, alerts | fg 7.2:1 on bg |
| `--color-warning-{bg,border,fg}` | `#fffbeb`, `#fde68a`, `#78350f` | warning | fg 8.6:1 on bg |
| `--color-danger-{bg,border,fg}` | `#fef2f2`, `#fecaca`, `#991b1b` | error, destructive | fg 7.6:1 on bg |
| `--color-danger` | `#dc2626` | destructive button background (text white 4.83:1) | — |
| `--color-info-{bg,border,fg}` | `#f0f9ff`, `#bae6fd`, `#075985` | info | fg 7.3:1 on bg |

### 1.2 Other values

| Group | Tokens |
|---|---|
| Radius | `--radius-sm` 6 px (badges, chips), `--radius-md` 8 px (inputs, buttons), `--radius-lg` 12 px (cards, panels) |
| Shadow | `--shadow-card` (1 px, very soft), `--shadow-overlay` (sidebar overlay, popovers, dialogs) |
| Type | `--font-sans`: the system UI stack. Sizes: page title 24/32 semibold; section title 16/24 semibold; body 14/20; caption 12/16; figures 20/28 semibold `tabular-nums` |
| Layout | sidebar 15 rem (240 px); content max width 80 rem (1,280 px), centred; page padding 16 px (< `md`), 24 px (`md`), 32 px (`xl`); vertical rhythm 24 px between page blocks, 16 px inside cards |
| Breakpoints | `md` 768 px: sidebar becomes a column. `xl` 1,280 px: two-column create, detail and push layouts |
| Motion | 150 ms ease-out for colour, transform and visibility. All durations near 0 under `prefers-reduced-motion: reduce` (FR-072) |

### 1.3 Tone mapping

The existing `Tone` in `shared/lib/labels.ts` is unchanged. Each tone now names an icon used by
`StatusBadge` and `Alert` (FR-014, FR-071).

| Tone | Token family | Badge icon | Alert icon |
|---|---|---|---|
| `success` | success | `CircleCheck` | `CircleCheck` |
| `warning` | warning | `CirclePause` | `TriangleExclamationPoint` |
| `destructive` | danger | `CircleX` | `CircleExclamationPoint` |
| `info` | info | `CircleDot` | `Info` |
| `outline` | neutral (border + foreground) | `CircleMinus` | — |

Icon names were checked against the installed `lucide-react@1.84.0`. Icons are always
`aria-hidden`; the text label is the meaning.

An unknown status (not expected, but defensive) renders its raw value with the `outline` tone
and icon (spec edge case).

---

## 2. Static presentation lookups (`src/shared/lib/presentation.ts`)

### 2.1 Task type presentation (FR-013)

Keyed by `TaskType` from `@sta/contracts`. The name comes from the existing `taskTypeLabel`.

| Type | Icon | Description (one line) |
|---|---|---|
| `FILE_READ` | `FileSearch` | Reads a file from the shared folder and records its contents. |
| `FILE_IMPORT` | `Import` | Imports CSV or JSON files into a dataset, row by row. |
| `FORM_FILL` | `ClipboardPen` | Fills a form template with data and produces a document. |
| `EMAIL` | `Mail` | Sends an email to one or more recipients (captured by Mailpit in development). |

Function: `taskTypePresentation(type: string)`. For an unknown value, it returns
`{ icon: CircleDot, name: <raw value>, description: "" }`, so the raw value is still shown
(spec edge case).

### 2.2 Field help (FR-043)

Keyed by field (`idempotencyKey`, `source`, `rule`, `timezone`, `maxAttempts`, `timeoutMs`).
Each entry is `{ term, text, example? }`:
- `term` is the lower-case name used in the help button's name "About <term>";
- the example, where the field takes free text, goes into the `Field` `hint`;
- the text goes into the HelpTip popover.

| Term | Help (plain words) | Example in hint |
|---|---|---|
| Idempotency key | A name you choose for this request. Sending the same key again returns the schedule already created instead of making a second one. | `order-42` |
| Source | Which system or person asked for this schedule. Used to find and filter schedules later. | `erp` |
| Rule | When the schedule repeats, written as 5 fields: minute, hour, day of month, month, day of week. | `0 8 * * 1-5` (08:00 on weekdays) |
| Timezone | The place whose clock the rule follows, so "08:00" means 08:00 there, including daylight-saving changes. | — (select) |
| Max attempts | How many times one run is tried before it is marked failed. Empty uses the system default. | `3` |
| Timeout | How long one attempt may take before it is stopped and counted as failed. Empty uses the system default. | `20000` (20 s) |

Existing hints that tests read keep their text. New example text is **appended** after the
existing hint.

---

## 3. Derived view models (pure, unit-tested)

### 3.1 Filter chips (`features/schedules-list/lib/filter-chips.ts`)

```text
filterChips(params: ListParams): FilterChip[]
FilterChip = { key: "status" | "type" | "lastRunStatus" | "source" | "sort" | "pageSize",
               label: string,          // "Status", "Type", "Last run", "Source", "Sort", "Page size"
               value: string,          // display value, e.g. "Paused", "Email", "Next run, soonest", "50"
               clear: ListChange }     // { status: undefined } | … | { sort: DEFAULT.sort } | { pageSize: DEFAULT.pageSize }
```

- A chip is produced for each filter key whose value is set, and for `sort` and `pageSize`
  when they differ from `DEFAULT_LIST_PARAMS` (AS3: values from the address are shown even
  while "More filters" is collapsed).
- Removing a chip calls the existing `onChange(chip.clear)`, through `withFilter`, so the page
  returns to 1 exactly as any 005 filter change does (FR-032).
- The accessible name of a chip's remove button is `Remove <label>: <value>`.
- The `SORTS` labels move from `FiltersBar.tsx` to this module, so the select and the chips
  share one source.
- `moreFiltersCount(params)` is the number of type, last run, sort and page size values that
  differ from the defaults. Status is left out, because the status tabs already show it.
  - The count is shown on the "More filters" button ("More filters, 2 active").
  - It **never** opens the panel (research R5).

### 3.2 Relative time (`shared/lib/time.ts`)

`formatRelative(iso: string, now: Date): string`. The thresholds are in research R13.
Properties: pure and deterministic for a given `now`, and English only.

### 3.3 Create summary (`features/create-schedule/lib/summary.ts`)

```text
summarizeForm(values: ScheduleFormValues, preview: CronPreviewState): FormSummary
FormSummary = {
  type:    { name, description, icon },                        // from §2.1
  timing:  | { kind: "once", text: "Once, on <instant>" | "Choose a date and time" }
           | { kind: "cron", rule: string, timezone: string,
               status: "idle" | "loading" | "ready" | "invalid" | "unavailable",
               description?: string, next?: string[] /* first 3 ISO occurrences */ },
  advanced: "System defaults" | "Up to N attempts · X s timeout" | partial variants
}
```

- `values` come from `useWatch`. `preview` is the `CronPreviewState` that the summary derives
  with `previewStateFor`, from the shared `askedRule` and the cached `useCronPreview` answer
  (research R9).
- The function never writes to the form (FR-042).

### 3.4 Detail key figures (`features/schedule-detail/lib/key-figures.ts`)

```text
keyFigures(schedule: ScheduleDetail, runsTotal: number | undefined, now: Date): KeyFigure[]
  next run   → formatRelative(nextRunAt, now) + exact time | "No upcoming run"
  last run   → latestRuns[0]?.status (badge) | "No run yet"
  runs       → `${n} run${n === 1 ? "" : "s"}` | loading
  retry      → `${maxAttempts} attempts · ${timeoutMs / 1000} s timeout`
```

Invariant: no figure's text equals a definition row's text (research R1, R10).

### 3.5 Push results (`features/push-simulator/lib/simulation.ts`, additive)

```text
resultFigures(summary: SimulationSummary) = {
  sent, created, replayed,
  errors: conflict + error,
  conflicts: conflict,                        // for the "incl. k conflicts" caption
  expected: `Expected: 1 created, ${sent - 1} replayed`,
  passed: guaranteeHeld                       // "Passed" / "Not passed", with icon
}
```

`summarize`, `verdictOf` and `deriveOutcome` are unchanged. The new function only reads their
output (FR-062).

### 3.6 Shell navigation (`src/app/navigation.ts`)

The 005 `NAV` array, with its `isActive` rules unchanged (FR-021), moves out of `layout.tsx`
and gains a `group` ("Scheduling" | "Tools") and an `icon`:

| Item | Group | Icon | Active when |
|---|---|---|---|
| Schedules | Scheduling | `ListChecks` | list or any detail path (005 regex) |
| Create | Scheduling | `CalendarPlus` | `/schedules/new` only |
| Push simulator | Tools | `Send` | `/push-simulator` |

Group headings are visible text, not links. The link names stay "Schedules", "Create" and
"Push simulator" (FR-003).

---

## 4. State transitions (UI only)

| Element | States | Transitions |
|---|---|---|
| Mobile sidebar | `closed` → `open` | menu button opens; nav item click, Escape or backdrop click closes. Always `open`-equivalent at ≥ `md` (CSS) |
| More filters | `closed` / `open` | user toggle only. Applied values stay visible as chips (FR-032) |
| Push step 2 | `closed` / `open` | user toggle, or forced open while there is a form error in its fields (FR-061). A past once time only changes its summary line ("time has passed") |
| Advanced | as in 005 | user toggle, or forced open on an `advanced.*` error |
| HelpTip | `closed` / `open` | click or Enter opens; Escape, outside click or a second click closes (Radix Popover) |

None of these states is stored in the address or in browser storage (FR-002).
