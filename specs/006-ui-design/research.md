# Research: Dashboard UI Redesign

**Feature**: 006-ui-design | **Date**: 2026-12-06 | **Spec**: [spec.md](./spec.md)

The spec leaves no NEEDS CLARIFICATION markers. The unknowns below came from reading the 005
code and its tests. The binding constraint is **SC-001 / FR-003: every existing test passes
unchanged**. Most decisions exist to keep that true while the layout changes.

Every decision applies to **`apps/web`** only (layer: web app, imports only `@sta/contracts`).

---

## R1. Test-stability invariants (what the redesign must not break)

**Decision**: treat the queries in the existing 005 tests as a fixed contract. It is listed in
[contracts/web-ui-delta.md](./contracts/web-ui-delta.md) §1, and every component change is
checked against it. The rules that drive the design:

| Existing query | Rule it imposes |
|---|---|
| `screen.getByRole("link", { name: "Schedules" })` (create tests, unscoped) | exactly **one** link named "Schedules" on any screen → breadcrumbs use different text (R6) |
| `getByRole("button", { name: "Clear filters" })` (list, filters applied) | exactly **one** "Clear filters" button while the table shows → the chips row hosts the single button; chips use "Remove …" names |
| `within(empty.parentElement).getByRole(...)` for both empty states | title text and action button/link are **siblings** in one container |
| `getByLabelText("Status" \| "Type" \| "Source" \| "Count" \| "Idempotency key" \| "Subject")` | no other element may carry that exact label; help buttons and tab groups use other names (R7, R4) |
| `getByRole("radio", { name: "Email" \| "File read" })` | the task type card's radio is named by the type name **only** (R8) |
| `getByText("5")`, `getByText("20 000 ms")`, `getByText("Active")`, `getByText(ID)`, `findByText("<description>")` on detail | key figures must not repeat any definition text node exactly (R10) |
| `getByRole("definition", { name: "Next run" })` (detail) | key figures must not use `<dt>`/`<dd>` or name a definition "Next run" (R10) |
| `findByText("Cancelled" \| "Paused", { selector: "header span" })` | the schedule status badge stays a single `span` with its label as an own text node, inside a `<header>`. No other `header span` may hold a status label |
| `getByRole("alert")` / `queryByRole("alert")` unscoped (create, list, detail, upload) | each state shows the same number of alerts as in 005 → `Alert` has no default role, and `ErrorState` renders exactly one `alert` (R12) |
| `getByText(/Sent 5 · Created 1 · …/)` and the exact verdict strings | the 005 summary line and the verdict stay as their own elements; the new figures are added beside them (R11) |
| `getByText("Calculating…")`, `/Preview unavailable/` (TimingFields harness) | the summary panel uses different wording for its preview states (R9) |
| `getByRole("button", { name: "Advanced settings" })` + `queryByLabelText("Max attempts")` absent while closed | Advanced keeps its Radix Collapsible, which unmounts its content (R5) |
| `getByRole("table", { name: "Push results" \| "Attempts" })`, column headers of the list | table names and header texts are unchanged |
| Push tests type into "Subject" and check "Email" without opening anything | the push simulator's collapsed step 2 must keep its controls in the DOM (R5) |

**Rationale**: the spec forbids test edits (SC-001), and CLAUDE.md asks before rewriting tests.
Writing the constraints down first turns "don't break tests" into checkable design rules.

**Alternatives considered**: updating the tests where the layout makes them awkward. Rejected:
it breaks SC-001 and needs explicit approval.

---

## R2. Design tokens: Tailwind v4 `@theme` in `index.css`

**Decision**: declare one set of semantic tokens with `@theme` in `apps/web/src/index.css`
(data-model §1): colours (background, surface, border, foreground, muted, primary, ring and four
tones), radii, shadows, a type scale and the font stack. Then:
- the shadcn primitives in `shared/ui/` (button, badge, card, input, select, textarea, table,
  tooltip, dialog) use the semantic utilities (`bg-surface`, `text-muted-foreground`,
  `bg-primary`, …);
- screen code uses only the semantic utilities and the spacing scale;
- raw palette classes (`neutral-*`, `red-*`, …) are allowed only inside `index.css`'s token
  definitions and `shared/ui/`.

Choices:
- **Accent / primary**: near-black `#171717` (neutral-900), as the spec's assumption asks. Used
  for primary buttons and for the current navigation item (a 3 px bar plus bold text).
- **Background** `#fafafa`, **surface** white, **border** `#e5e5e5`.
- **Muted text** `#6b6b6b` (5.33:1 on white, 5.11:1 on `#fafafa`, 4.89:1 on `#f5f5f5`; `#737373` was 4.34:1 on `#f5f5f5`, found by the T079 axe scan). The 005 code's
  `text-neutral-400` on text (2.5:1) is replaced.
- **Focus ring**: 2 px `#171717` with a 2 px white offset (≥ 3:1 against both).
- **Font**: the system UI stack. No web font: it would need a download or a new dependency.
- **Numbers**: `tabular-nums` for figures and times.

**Rationale**: FR-010 and FR-011. Tailwind v4 creates utilities from `@theme` variables, so no
config file and no dependency is needed.

**Alternatives considered**:
- a CSS-in-JS theme: a new dependency, against the stack;
- a branded colour accent (indigo): rejected by the spec's assumption;
- dark mode: out of scope (FR-010).

---

## R3. One sidebar for every width (no second `nav`)

**Decision**: the shell renders **one** `<aside>` that holds the product name, the
`<nav aria-label="Main">`, and the readiness indicator in its footer.
- **≥ 768 px (`md`)**: the aside is a sticky column, 15 rem wide.
- **< 768 px**: the same element becomes an off-canvas panel. Classes only: `max-md:fixed`,
  `max-md:-translate-x-full max-md:invisible` while closed. A top bar shows a menu button
  (`aria-expanded`, `aria-controls`, named "Open navigation" / "Close navigation").
- **Closing**: choosing a nav item (`onClick`), Escape (a `keydown` listener only while open),
  or clicking the backdrop.
- **Focus**: opening moves focus to the current nav item. Closing with Escape or the backdrop
  returns focus to the menu button.
- `visibility: hidden` (`invisible`) removes the closed panel from the tab order and the
  accessibility tree in real browsers.

**Rationale**:
- Two navs (a desktop one and a mobile Dialog) would make `getByRole("navigation",
  { name: "Main" })` and the unscoped `getByRole("link", { name: "Schedules" })` find two
  matches.
- A CSS-only breakpoint needs no `matchMedia` code (jsdom has none) and no new logic.
- "Tablet-size" is read as 768 px. Below it the content would be narrower than about 520 px
  next to a 240 px sidebar.

**Alternatives considered**:
- Radix Dialog for mobile: needs a second nav;
- a `useMediaQuery` hook: works, but adds JS for something CSS does;
- 1,024 px breakpoint: tablets in portrait would lose the sidebar, which the spec does not ask.

---

## R4. Status tabs: a toggle-button group, not ARIA tabs

**Decision**: render the quick status filter as `role="group"` named "Filter by status", with
one `<button aria-pressed>` per value: All, Active, Paused, Cancelled, Completed. The order
comes from `ScheduleStatus.options`, with All first. A button calls the same
`onChange({ status })` that the Status select uses. The Status select moves into "More filters"
and stays available (FR-030).

**Rationale**:
- These controls filter one table; they do not switch panels, so the ARIA tabs pattern
  (`tablist`/`tabpanel` and roving arrow keys) would be wrong semantics plus extra key handling.
- Pressed buttons are reachable with Tab and work with Enter or Space (SC-007).
- The group's name must not be "Status", or `getByLabelText("Status")` finds two elements.

**Alternatives considered**:
- `role="tablist"`: wrong pattern;
- links with `?status=`: they would duplicate the address writing that `withFilter` already
  does, and they reset other parameters differently.

---

## R5. Collapsed sections: two mechanisms, chosen per existing test

**Decision**:
- **Advanced** (create and push): keep the 005 `AdvancedFields` Radix Collapsible, which
  unmounts while closed. Its tests rely on "Max attempts" being absent while closed, and on
  auto-open on error (FR-040 already met).
- **"More filters"** (list) and **push step 2, payload and timing**: a new
  `shared/ui/disclosure.tsx`:
  - a `<button aria-expanded aria-controls>` plus a panel that is **always mounted**;
  - the panel carries `data-state="open|closed"` and the class `data-[state=closed]:hidden`;
  - in a browser, `display: none` hides the panel from sight, the tab order and assistive
    technology;
  - the controls stay in the DOM, so their values, field arrays and registrations never reset.
- **Open rules** (computed while rendering, no effect):
  - More filters opens **only** when the user opens it ("opens on demand", FR-031). Applied
    values stay visible as chips while it is closed (FR-032, AS3, spec edge case), and the
    trigger shows how many are active ("2 active"). Forcing it open would also stop the user
    from closing it while a filter is applied;
  - push step 2 is open while the user opened it **or** the form has an error under `type`,
    `payload.*`, `timing.*` or `advanced.*` (FR-061). A once time that has passed does **not**
    open it. Instead, the section's one-line summary says "time has passed", and the full
    notice shows when the section is open.

**Note**: the existing list and push tests use these controls without opening the sections.
They keep passing because jsdom applies no stylesheet: the tests exercise behaviour, not
visibility. Visibility is checked by:
- new tests that assert `aria-expanded` and `data-state` (default closed, open on error);
- the manual walkthrough ([quickstart.md](./quickstart.md) §3).
This is stated openly so it is not mistaken for a test weakening: no existing assertion
changes meaning.

**Rationale**: unmounting the push simulator's payload fields would break five unchanged tests
(SC-001). It would also drop the field-array state that RHF re-seeds on mount. Keeping
Advanced on Radix preserves its tested unmount behaviour.

**Alternatives considered**:
- Radix Collapsible with `forceMount`: Radix then sets the `hidden` attribute, which jsdom
  honours, so the unchanged tests fail;
- `<details>/<summary>`: the `open` state cannot be forced from errors without an effect, and
  styling differs across browsers;
- leaving the sections open: fails FR-031 and FR-061.

---

## R6. Page header and breadcrumbs

**Decision**: a `shared/ui/page-header.tsx` component with:
- an optional breadcrumb, `<nav aria-label="Breadcrumb">`;
- the title, as `h1`;
- a one-sentence description;
- an actions slot.

Every screen uses it (FR-023). Rules:
- **Breadcrumb text**: "All schedules" on Create and Detail, then the current page name.
  "Schedules" is avoided because the create tests click the unscoped `link "Schedules"`, which
  must stay the sidebar item.
- **New schedule**: a link in the header's actions on List, Detail, Push simulator and Not
  found. It is absent on Create (AS5).
- **Detail**: the header is the existing `ScheduleHeader`, extended (R10). The 005 `h1` text
  "{Type} schedule" is kept.
- **Not found** (route `*`): the header "Page not found", a description, and a "Back to
  schedules" link. The "Page not found" text stays.

**Alternatives considered**: breadcrumb text "Schedules" with a different `aria-label`. It
breaks WCAG label-in-name expectations, and a second link would still match by visible
text-based names in some tools.

---

## R7. Field help: a Popover button **outside** the `<label>`

**Decision**: a `shared/ui/help-tip.tsx` component:
- a ghost icon button (`CircleQuestionMark`) named `About <term>`, for example "About
  idempotency key";
- it opens a Radix Popover (`radix-ui` is already a dependency) with one or two plain sentences
  from the `FIELD_HELP` lookup (data-model §2.2);
- `Field` (`shared/schedule-form/components/field.tsx`) gains an optional `help` prop and
  renders the HelpTip **next to** the `<Label>`, never inside it;
- the push simulator's own key and source fields, and the list's Source filter, use the same
  component.

**Rationale**:
- inside the label, the button's text would join the label text, and
  `getByLabelText("Idempotency key")` would stop matching;
- a click-opened Popover works on touch and keyboard (AS4), and stays open while read; a hover
  tooltip does neither;
- FR-043's examples go in the existing `hint` text (data-model §2.2).

**Alternatives considered**: a Tooltip (hover/focus only, not reliable on touch); an inline
expandable paragraph (more layout shift, more noise).

---

## R8. Task type cards stay a native radio group

**Decision**: `TaskTypeFields` keeps the visually hidden native `<input type="radio"
name="task-type">` and the `choose()` handler. Each card is the input's `<label>`:
- it shows the icon, the type name and the description;
- the input gets `aria-labelledby` = the name element and `aria-describedby` = the description
  element, so its accessible name stays exactly "Email" or "File read";
- the selected card shows the accent border and a check mark (not colour only);
- keyboard focus on the hidden input draws a ring on the card (`has-[:focus-visible]:ring-2`).

**Rationale**: FR-041 (single choice for keyboard and assistive technology) and R1 (radio
names unchanged). Native radios give arrow-key behaviour for free.

**Alternatives considered**: Radix RadioGroup. It is a rewrite of a working control and
changes its semantics in tests (`role="radio"` on buttons, `checked` via `aria-checked`).

---

## R9. Create summary: read the preview, never ask again

**Decision**:
- **Share the rule, not the result.** `CronPreview` publishes the **debounced rule it asked
  about** (`{ cronExpr, timezone }`, client state) through the form signals:
  `ScheduleFormSignals` gains `setAskedRule`, and `useScheduleForm` returns `askedRule`. The
  resolver context is unchanged.
- **One derivation.** The logic in `CronPreview` that turns current rule + asked rule + answer
  into loading, idle or the answer moves into an exported pure function
  `previewStateFor(current, asked, answer)` in the same file. `CronPreview` keeps using it,
  with unchanged texts.
- **Same query key.** `ScheduleSummary` (`features/create-schedule/components/`):
  - watches the current rule (`useWatch`) and reads `askedRule`;
  - calls `useCronPreview({ ...askedRule, enabled: kind === "cron" && askedRule !== null })`,
    the **same query key** already in the cache, so TanStack Query serves it with no new
    request (`staleTime` 60 s);
  - then applies `previewStateFor`.

  Server state stays inside TanStack Query (Constitution IX), and no effect copies query
  results. The request log is identical (FR-042, SC-002); T045 asserts exactly one
  `cron-preview` call per rule.
- **Wording** differs from `CronPreview` (R1): "Working out the next runs…", "Next runs
  unavailable", "Rule not valid". The `ready` state shows the description and the first 3
  occurrences in the browser zone.
- **Once timing**: "Once, on <formatInstant(localInputToIso(value))>", or "Choose a date and
  time".
- **Advanced**: "System defaults", or "Up to N attempts · X s timeout".
- **Submit**: the panel holds the alerts (root error, conflict, failure) and the single
  submit button.

**Rationale**: FR-042 says the summary only reflects what the form holds. A second preview hook
with its own debounce could, at an edge, send a request the 005 screen never sent. Sharing the
debounced key avoids that: both observers use one key at one time.

**Alternatives considered**:
- a second `useCronPreview` call with its **own** debounce: fragile, because separate debounce
  timing could produce an extra key;
- copying the query result into `useState` with an effect: rejected, because it mirrors server
  state outside TanStack Query (Constitution IX);
- moving `CronPreview` into the summary: the spec keeps it in the Timing section.

---

## R10. Detail: header, key figures and two columns from existing data only

**Decision**:
- **`ScheduleHeader`**: adds the task-type icon, the live indicator (moved from below the
  header), and a tooltip on each lifecycle button:
  - Pause: "Stop planning new runs until resumed";
  - Resume: "Plan runs again from the next occurrence";
  - Cancel: "End this schedule for good; pending runs are cancelled".
  The Cancel AlertDialog is unchanged.
- **`KeyFigures`** (new), outside `<header>`, from `schedule.data` and `runs.data.total` only:
  - **Next run**: relative time ("in 5 min") plus the exact time on hover or focus, or "No
    upcoming run";
  - **Last run**: a badge for `latestRuns[0].status`, or "No run yet";
  - **Runs**: "N runs" (`runs.data.total`), or a skeleton while loading;
  - **Retry policy**: "N attempts · X s timeout", one text node.
  These strings never equal a definition row's text ("5", "20 000 ms", the description, the
  id), so the detail tests' `getByText` stay unique (R1).
- **Layout**: at `xl` (≥ 1280 px) a `grid-cols-[minmax(0,1fr)_22rem]`: Runs card on the left,
  `DefinitionCard` (definition + input) on the right, `sticky top-6`. Below `xl` they stack:
  runs first, definition second. Both are visible without a click (FR-052).
- **Not found**: the `EmptyState` (R12) with "Schedule not found" and the existing "Back to
  schedules" link.

**Rationale**: FR-050 to FR-052 with no new query (FR-002). `latestRuns` is already in the
detail response.

**Alternatives considered**: tabs for Runs and Definition. They hide one of the two, which
FR-052 forbids.

---

## R11. Push simulator: two columns, figures added beside the 005 summary

**Decision**:
- **Layout**: at `xl`, configuration on the left, results on the right; stacked below.
- **Callout**: an info `Alert` above both explains idempotency (FR-060).
- **Configuration**:
  - step 1, `SimulatorControls`: key with New key, source, count, mode;
  - step 2: a `Disclosure` named "Payload and timing" containing `TaskTypeFields`,
    `TimingFields` and `AdvancedFields`. Its trigger shows a one-line restatement such as
    "Email · once, in 10 min". It opens per R5.
- **Results** (`SimulationSummary`), shown once there are answers:
  - four figures: Sent, Created, Replayed, Errors, where Errors = `conflict + error` and the
    caption shows "incl. k conflicts" when `k > 0`;
  - an **expected outcome** line: "Expected: 1 created, N−1 replayed", with a pass or fail
    mark. The mark is an icon plus the words "Passed" or "Not passed", from
    `summary.guaranteeHeld`;
  - the existing 005 line ("Sent … · Distinct schedules d") and `verdictOf(summary)` stay
    unchanged as their own elements (R1);
  - then `ResultsTable`.
- **Busy state**: every configuration control stays disabled while a batch runs (005
  behaviour).

**Rationale**: FR-060 to FR-062, computed only from `SimulationSummary` (data-model §3.5).

---

## R12. Shared feedback components

**Decision**: add to `shared/ui/`:
- **`alert.tsx`**: a tone (error, warning, info, success), an icon, a title and the body.
  The caller passes `role`: `alert` for errors, `status` for notices. `ErrorState` is rebuilt
  on it with the same text, the same `role="alert"`, and the same Retry and code/reference
  lines (FR-071).
- **`empty-state.tsx`**: an icon, title and description, then the action. The title `<p>` and
  the action are **siblings** in one container (R1).
- **`stat.tsx`**: a label and a value, used by the key figures and the push figures.
- **`relative-time.tsx`**: a `<time dateTime>` with `tabIndex=0`, the relative text, and a
  Tooltip with `formatInstant(iso)` (FR-033). It takes `now` from one `useNow(30_000)` per
  table, not one timer per cell.
- **`status-badge.tsx`**: gains a per-tone icon before its text (FR-014). The label text
  stays the badge's own text node.
- **`skeleton.tsx`**: shaped placeholders: list rows, key figures, the definition list and the
  summary panel (FR-070).

**Alternatives considered**: a toast-only error style (rejected: errors must stay visible in
place, as in 005).

---

## R13. Relative time and English-only formatting

**Decision**:
- **`formatRelative(iso, now)`**: a pure function in `shared/lib/time.ts`, with unit tests and
  a fixed `now`:
  - within ±60 s: "just now" (past) or "in less than a minute" (future);
  - under 60 min: "5 min ago" / "in 5 min";
  - under 24 h: "3 h ago" / "in 3 h";
  - under 30 days: "2 days ago" / "in 2 days" ("1 day" singular);
  - beyond that: a short date ("Mar 4, 2027"); the exact time stays in the tooltip.
- **English Intl**: every `Intl.DateTimeFormat` in `time.ts` uses the locale `"en"` instead of
  the browser default, so dates read in English in any browser language (FR-004). The **time
  zone** stays the browser's, as in 005 (Constitution IX).

**Rationale**:
- `Intl.RelativeTimeFormat` cannot produce "just now" or "in less than a minute" and adds
  trailing periods in the short style. Twenty lines of code are simpler than working around
  it.
- Operators may use a non-English browser language (the default zone is `Asia/Ho_Chi_Minh`).
  Without a fixed locale, month names would appear in that language inside an English UI.

**Alternatives considered**: date-fns `formatDistance`. A new dependency, and 005 already
rejected a date library.

---

## R14. Accessibility and motion verification without new dependencies

**Decision**:
- **SC-006** (no serious or critical issues): checked in the browser with the axe DevTools
  extension or Lighthouse's accessibility audit, screen by screen. Results are recorded in the
  quickstart walkthrough. jsdom cannot compute colour contrast, so a vitest-axe run would miss
  the main risk and add a dependency.
- **SC-005** (360 px to 1,920 px): checked with the browser's responsive mode. Wide tables
  scroll inside the existing `Table` wrapper (`overflow-x-auto`). Long values use `break-words`
  or `truncate` with the full value in `title`.
- **FR-072**: spinners and pulses use `motion-safe:` variants. A global rule under
  `@media (prefers-reduced-motion: reduce)` in `index.css` reduces transition and animation
  durations to near zero.
- **New component tests** cover what jsdom can check:
  - the shell: menu button `aria-expanded`, Escape closes, the current item;
  - chips: one chip per applied filter, removal clears only that one;
  - the status toggle group;
  - disclosure default and auto-open;
  - help popovers name their terms;
  - summary text, with exactly one preview request;
  - key figures from data;
  - push figures and the pass/fail text;
  - `formatRelative`.

**Alternatives considered**: adding `axe-core` + `vitest-axe` (a dependency for a check jsdom
cannot do well); Playwright (rejected in 005 R14; a stack change).
