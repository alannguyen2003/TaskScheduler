---

description: "Task list for feature 005: Web Dashboard"
---

# Tasks: Web Dashboard

**Input**: Design documents from `specs/005-web-dashboard/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: required. Constitution V asks for:
- unit tests for the new use case, with `FakeClock`;
- a contract suite for the new port, run against both implementations;
- an api e2e test for the new endpoint.

On the web side, `docs/architecture.md` §11 asks for service and component tests (Vitest,
Testing Library, user-event, fake timers). Within each phase, the test tasks come first and
must fail before the matching implementation task starts.

**Organization**: tasks are grouped by user story (spec.md):
- US1: find and monitor schedules (P1);
- US2: inspect and control a schedule (P1). It also adds the cron preview endpoint, because
  US2 is the first story that needs it, for the description;
- US3: create a schedule (P2);
- US4: push simulator (P3).

Each task names its file, and the path shows its layer:
- `packages/application`, `packages/infrastructure` or `packages/contracts`;
- `apps/api` (composition root);
- `apps/web` (web app, imports only `@sta/contracts`).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (a different file, and no dependency on an unfinished task)
- **[Story]**: the user story the task belongs to (US1–US4)

## Path conventions

- Backend: `packages/{application,infrastructure,contracts}/src/…`, `apps/api/src/…`,
  `apps/api/test/…`. The test file suffix selects the Vitest project: `*.unit.test.ts`,
  `*.contract.test.ts`, `apps/*/test/**/*.e2e.test.ts`.
- Web: `apps/web/src/…`. Tests are `*.test.ts(x)` next to the code, in the `web` Vitest project
  (jsdom). Use the fetch-stub pattern of `apps/web/src/services/http-client.test.ts`, and
  `vi.useFakeTimers()` for debounce and polling.
- Use the `@/` alias inside `apps/web`. Components never call `fetch`. Hooks call services
  through TanStack Query, with keys from `query-keys.ts` (Constitution IX).
- `pnpm lint` fails on CRLF in this checkout. Run Prettier with `--end-of-line auto`. See the
  project memory note.

---

## Phase 1: Setup

**Purpose**: the branch, the new dependencies, the shadcn primitives and the lint guard.

- [X] T001 Create and check out the branch `005-web-dashboard` from `main`. Confirm that `.specify/feature.json` points at `specs/005-web-dashboard`
- [X] T002 Add the web dependencies (research R4):
  - `pnpm --filter @sta/web add react-hook-form@^7 @tanstack/react-table@^8 radix-ui@^1 sonner@^2`, recorded in `apps/web/package.json`;
  - run `pnpm install`;
  - check that `pnpm --filter @sta/web typecheck` and `pnpm lint:arch` stay green.
- [X] T003 Add `cronstrue@^3` to `packages/infrastructure/package.json` with `pnpm --filter @sta/infrastructure add cronstrue@^3` (research R2), after T002: both rewrite `pnpm-lock.yaml`. `pnpm lint:arch` must stay green: cronstrue is allowed only in infrastructure
- [X] T004 Add the shadcn/ui (new-york) components on `radix-ui` to `apps/web/src/shared/ui/`, after T002, which installs `radix-ui`: `table.tsx`, `input.tsx`, `textarea.tsx`, `label.tsx`, `select.tsx`, `checkbox.tsx`, `dialog.tsx`, `alert-dialog.tsx`, `collapsible.tsx`, `tooltip.tsx`, `sonner.tsx`, `skeleton.tsx`.
  - Follow `apps/web/components.json`: aliases `@/shared/ui` and `@/shared/lib/utils`.
  - Keep the existing `button.tsx`, `card.tsx` and `badge.tsx` style (neutral palette).
  - The shadcn CLI or copied sources are both fine. Run `pnpm format`.
- [X] T005 [P] Add the `apps/web/**/*.{ts,tsx}` block rule to `eslint.config.mjs` (research R12, contracts/web-ui.md §7):
  - `no-restricted-syntax` on `JSXAttribute[name.name='dangerouslySetInnerHTML']` and `JSXAttribute[name.name='srcDoc']`, each with a message naming FR-009;
  - prove it fires with `pnpm exec eslint --stdin --stdin-filename apps/web/src/probe.tsx` fed a one-line component using each attribute (no file is committed);
  - `pnpm lint` must stay green.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: what every screen uses:
- the http client extension;
- the query keys;
- the shared libraries (time, labels, error messages, the work-in-progress rule);
- shared UI building blocks;
- real routes and navigation.

**⚠️ CRITICAL**: no user-story work starts before this phase is complete.

### Tests (write first, must fail)

- [X] T006 [P] Extend `apps/web/src/services/http-client.test.ts` (research R15):
  - `requestWithMeta` returns `{ status, headers, body }` on 2xx;
  - it throws the same `ApiError` as `request` on an envelope, a non-envelope body or a network failure;
  - a `FormData` body is sent without a `Content-Type` header;
  - a JSON body is sent with `Content-Type: application/json`;
  - `request` keeps its existing behaviour.
- [X] T007 [P] Write `apps/web/src/shared/lib/work-in-progress.test.ts` from data-model §5:
  - **`runInProgress`**:
    - `running` → true;
    - `pending` or `retrying` with `nextAttemptAt` ≤ now → true;
    - `pending` in the future → false;
    - falls back to `scheduledAt` when `nextAttemptAt` is null;
    - terminal statuses → false.
  - **`rowInProgress`**:
    - `lastRun.status = running` → true;
    - `nextRunAt` ≤ now → true;
    - `nextRunAt` null or in the future → false.
  - **`nextRefetchDelay`**:
    - 3000 when anything is in progress;
    - otherwise time-to-earliest-future-due + 1000;
    - capped at 3 600 000;
    - `false` when there is nothing.
- [X] T008 [P] Write `apps/web/src/shared/lib/time.test.ts`, `labels.test.ts` and `error-message.test.ts` (research R13, R15; data-model §6):
  - **time**: `formatInstant` names the zone, and a given zone is honoured, using fixed instants and `Asia/Ho_Chi_Minh` vs `UTC`; `formatLag(1250)` → "1 250 ms · 1.3 s".
  - **labels**: every `ScheduleStatus`, `RunStatus`, `AttemptOutcome` and `CancelReason` has a label and a tone. The four cancel-reason texts are exactly those in data-model §6.
  - **error-message**:
    - `INVALID_STATE_TRANSITION` with `details` status `cancelled` → "This schedule is already cancelled";
    - `NETWORK_ERROR` → "Cannot reach the system";
    - an unknown code → its server message;
    - the result always exposes `code` and `correlationId`.

### Implementation

- [X] T009 Add `requestWithMeta` and the shared internal `send()` to `apps/web/src/services/http-client.ts`. Handle FormData and JSON bodies; `request` keeps its signature (research R15). Makes T006 pass
- [X] T010 [P] Implement `apps/web/src/shared/lib/work-in-progress.ts`: `runInProgress`, `rowInProgress` and `nextRefetchDelay`, taking `now: number` as a parameter so tests need no global clock. Makes T007 pass
- [X] T011 [P] Implement `apps/web/src/shared/lib/time.ts` (research R13):
  - `formatInstant(iso, zone?)`;
  - `browserZone()`;
  - `formatLag(ms)`;
  - `toLocalInputValue(date)` and `localInputToIso(value)` for datetime-local;
  - `timezoneOptions()`: `Intl.supportedValuesOf("timeZone")` with `Asia/Ho_Chi_Minh` first, and a short fallback list.
- [X] T012 [P] Implement `apps/web/src/shared/lib/labels.ts` (status, outcome and cancel-reason labels and badge tones) and `apps/web/src/shared/lib/error-message.ts` (`describeError(error: unknown) → { message, code, correlationId }`). Make T008 pass
- [X] T013 [P] Add `apps/web/src/shared/hooks/use-debounced-value.ts`: state plus a timer, no fetching, cleared on unmount. Test it with fake timers in `use-debounced-value.test.ts`
- [X] T014 Extend `apps/web/src/services/query-keys.ts` with `scheduleKeys` and `cronKeys`, exactly as in contracts/web-ui.md §3. Keep `systemKeys`
- [X] T015 [P] Add the shared UI pieces in `apps/web/src/shared/ui/` (contracts/web-ui.md §6), tested in `shared-ui.test.tsx`:
  - `status-badge.tsx`: text label plus tone from `labels.ts`. The test asserts the visible text, not only the colour (FR-006);
  - `code-block.tsx`: `<pre>` with text children only, collapsible when long, scrollable, optional label. The test asserts that `"<b>x</b>"` renders as text;
  - `copy-button.tsx`: `navigator.clipboard.writeText`, with an accessible name;
  - `error-state.tsx`: message, code and correlation id from `describeError`, plus a Retry button.
- [X] T016 Replace the placeholders in `apps/web/src/app/` (contracts/web-ui.md §1):
  - `router.tsx` gets the routes `/` → redirect `/schedules`, `/schedules`, `/schedules/new` (before `:id`), `/schedules/:id`, `/push-simulator` and `*`. Each route gets a temporary page stub, and the `Welcome` card is removed;
  - `layout.tsx` gets the nav links Schedules, Create and Push simulator (`NavLink`, `aria-current`) and keeps `ReadinessIndicator`;
  - `providers.tsx` adds `<Toaster />`;
  - test in `apps/web/src/app/layout.test.tsx`: the nav renders, the active link is marked, and `/` redirects.

**Checkpoint**: `pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test:unit` are green, and the app shell navigates between the stubs.

---

## Phase 3: User Story 1 - Find and monitor schedules (Priority: P1) 🎯 MVP

**Goal**: the schedules list, with filters, sort and paging kept in the address, status badges, empty and error states, and self-refresh only while a row has work in progress (FR-010–FR-016).

**Independent Test**: load known schedules through the API (Bruno). Every filter, sort and page shows the expected rows and total, and survives a reload and a shared link. The Network tab is silent while every row is idle (quickstart §2.3).

### Tests for User Story 1 (write first, must fail)

- [X] T017 [P] [US1] Write `apps/web/src/features/schedules-list/lib/list-params.test.ts` (data-model §4, research R5):
  - each parameter is parsed on its own;
  - an invalid value is dropped and the defaults apply;
  - `pageSize` is only one of 10, 20, 50 or 100;
  - `toSearchParams` leaves defaults out;
  - `withFilter(params, change)` resets `page` to 1.
- [X] T018 [P] [US1] Write `listSchedules` tests in `apps/web/src/services/schedules.service.test.ts`:
  - the query string is built from the params, leaving out absent and default values;
  - the body is parsed with `ScheduleSummaryPageSchema`;
  - a 400 envelope becomes `ApiError`.
- [X] T019 [P] [US1] Write `apps/web/src/features/schedules-list/SchedulesListPage.test.tsx`, with the service mocked through the fetch stub and a `MemoryRouter`:
  - **Filters and address**: changing Status or Type updates the address and resets to page 1. The source input is debounced (fake timers).
  - **Invalid address**: `?status=bogus&page=0` → the default view, and the address is replaced (FR-013).
  - **Page past the end**: an empty page with `total > 0` → the last page.
  - **Empty states**: `filtered-empty` vs `system-empty` texts and actions (FR-014).
  - **Rows**: the columns of FR-011, and the first cell links to `/schedules/:id`.
  - **Errors**: the error state shows the code and correlation id, and Retry refetches.
  - **Refresh fails while rows are shown (FR-005)**: after a successful load, the next poll answers with a network failure. An error banner shows "Cannot reach the system", the correlation id and Retry, and the rows are marked as out of date (dimmed, with "Last updated <time>"). Retry clears the banner on success.
  - **Refresh**: the Refresh button refetches.
  - **Polling (SC-005)**: with all rows idle (`lastRun` not `running`, and `nextRunAt` null or more than 60 s ahead), advancing 60 s makes 0 extra calls. With a row `nextRunAt` 5 s ahead, one call at about 6 s, then 3 s polling while a row's `lastRun` is `running`. Polling stops when the row turns `success`. With `document.visibilityState = "hidden"` (dispatch `visibilitychange`), polling stops, and it resumes when visible.

### Implementation for User Story 1

- [X] T020 [US1] Implement `apps/web/src/features/schedules-list/lib/list-params.ts`: `parseListParams(URLSearchParams)`, `toSearchParams(params)` and `withFilter`, using the contracts `ScheduleStatus`, `TaskType`, `RunStatus`, `SourceNameSchema` and `ScheduleSort`. Makes T017 pass
- [X] T021 [US1] Add `listSchedules(params)` to `apps/web/src/services/schedules.service.ts`, using `request` with `ScheduleSummaryPageSchema`. Makes T018 pass
- [X] T022 [US1] Implement `apps/web/src/features/schedules-list/hooks/use-schedules-list.ts` (contracts/web-ui.md §4):
  - `useQuery({ queryKey: scheduleKeys.list(params), queryFn, placeholderData: keepPrevious })`;
  - `refetchInterval` from `nextRefetchDelay` over `rowInProgress`;
  - `refetchIntervalInBackground: false`;
  - it also exposes `refetch` and an `isPolling` flag.
- [X] T023 [P] [US1] Implement `apps/web/src/features/schedules-list/components/FiltersBar.tsx`:
  - Selects for Status, Type, Last run, Sort and page size, each with an "Any" option where it applies;
  - a Source input via `useDebouncedValue` that writes to the address only when `SourceNameSchema` accepts it;
  - Clear filters;
  - every control labelled.
- [X] T024 [P] [US1] Implement `apps/web/src/features/schedules-list/components/SchedulesTable.tsx` with TanStack Table. Columns per FR-011:
  - the timing cell is either a `formatInstant` instant or `cronExpr` + zone, with no description (Clarifications Q1);
  - Last run is a badge + time, or "No run yet";
  - Next run, or "—";
  - the first cell is a `Link`;
  - skeleton rows while loading.
- [X] T025 [P] [US1] Implement `apps/web/src/features/schedules-list/components/Pagination.tsx`: Previous and Next, "Page x of y", total; buttons disabled at the ends
- [X] T026 [US1] Implement `apps/web/src/features/schedules-list/pages/SchedulesListPage.tsx` and wire it to `/schedules` in `router.tsx`:
  - reads and writes `useSearchParams` (with `replace` for corrections);
  - clamps a page past the end;
  - shows the empty states, `ErrorState`, the Refresh button and the live region "Updating every few seconds" / "Up to date";
  - when `isError && data` (a background refresh failed), shows `ErrorState` as a banner above the table and marks the rows as out of date with the last success time (`dataUpdatedAt`) (FR-005).
  Makes T019 pass.

**Checkpoint**: US1 works alone against the running API. This is the MVP.

---

## Phase 4: User Story 2 - Inspect a schedule, its runs and attempts, and control it (Priority: P1)

**Goal**: the detail screen, with the definition (including the cron description), runs and expandable attempts, per-type results shown safely as text, and Pause, Resume and Cancel. It refreshes only while work is in progress (FR-009, FR-020–FR-028). It also delivers the backend `GET /api/cron-preview` endpoint, which US3 reuses (FR-034a).

**Independent Test**: create schedules through the API, one per type, plus a retry→fail one and a recurring one with several runs. Every shown field matches the API. Lifecycle actions behave per status, including a race. Hostile content stays text (quickstart §2.1, §2.4).

### Tests for User Story 2 (write first, must fail)

- [X] T027 [P] [US2] Write `packages/contracts/src/schedules/cron-preview.unit.test.ts` (contracts/http-cron-preview.md):
  - `CronPreviewQuerySchema`: required `cronExpr` with exactly 5 fields; `timezone` optional and IANA-checked; `count` coerced, 1–10, default 5; unknown keys refused;
  - `CronPreviewResponseSchema` accepts the documented example.
- [X] T028 [P] [US2] Write the `CronDescriber` contract suite in `packages/application/src/testing/cron-describer.contract.ts`, using the four cases in contracts/ports.md, and run it against the stub in `packages/application/src/testing/stub-cron-describer.contract.test.ts`
- [X] T029 [P] [US2] Write `packages/application/src/use-cases/schedules/preview-cron.unit.test.ts` (contracts/ports.md, data-model §1.1), with `FakeClock`, `StubCronCalculator` and `StubCronDescriber`:
  - `count` occurrences, strictly increasing, the first after now;
  - the default timezone is used when none is given;
  - `syntax` and `no_future_occurrence` throw `InvalidCronExpressionError` with details identical to `SubmitSchedule`'s;
  - a calculator that runs out before `count` → `no future occurrence`;
  - **parity (SC-006)**: for each data-model §2.1 fixture scripted in the stub, `PreviewCron.execute(...).occurrences[0]` equals the `nextRunAt` of `CreateSchedule` built with `schedule-test-kit` at the same FakeClock instant.
- [X] T030 [P] [US2] Write `packages/infrastructure/src/time/cronstrue-describer.unit.test.ts` and `packages/infrastructure/src/time/cronstrue-describer.contract.test.ts`:
  - **unit (R2 spike)**: pin cronstrue 3's exact wording for every data-model §2.1 rule, then record the pinned strings in data-model §2.3; garbage input returns the trimmed expression;
  - **contract**: run `describeCronDescriberContract` against `CronstrueDescriber`.
- [X] T031 [P] [US2] Write `apps/api/test/cron-preview.e2e.test.ts`. Inject a `FakeClock` and a `RecordingScheduler` as in `apps/api/test/next-run-time.e2e.test.ts`.
  - For every data-model §2.1 fixture, `GET /api/cron-preview` → 200 with 5 increasing occurrences and a non-empty description. Then `POST /api/schedules` with the same rule and zone answers `nextRunAt === occurrences[0]` (SC-006). This includes `30 2 * * *` Europe/Berlin across a DST gap.
  - The data-model §2.2 refusals return the documented code and details.
  - A missing timezone uses `DEFAULT_TIMEZONE`.
  - `count=11` and an unknown parameter → `VALIDATION_ERROR`.
  - `X-Correlation-Id` is echoed, and `Cache-Control: no-store` is set.
- [X] T032 [P] [US2] Add service tests to `apps/web/src/services/schedules.service.test.ts` and a new `apps/web/src/services/cron.service.test.ts`:
  - `getSchedule`, `listRuns(id, page)` (pageSize 20), `pauseSchedule`, `resumeSchedule` and `cancelSchedule`: method, path and parsing with the contracts schema, and a 409 becomes `ApiError` with details;
  - `previewCron`: the query string, a 400 `INVALID_CRON_EXPRESSION` becomes `ApiError`.
- [X] T033 [P] [US2] Write `apps/web/src/features/schedule-detail/lib/action-availability.test.ts`: the data-model §6 table for every `ScheduleStatus`
- [X] T034 [P] [US2] Write `apps/web/src/features/schedule-detail/ScheduleDetailPage.test.tsx`:
  - **Definition**: shown per FR-020, including the cron description from a mocked preview and the overrides.
  - **Runs**: the runs table; expand → attempts with lag and a copyable correlation id; `?runsPage` paging.
  - **Actions**: allowed per status. Cancel opens a confirm; declining sends nothing; confirming sends one PATCH and the status updates without reload.
  - **Pause** updates the status and next run.
  - **Refusal (FR-026)**: a 409 shows the plain-words message and refetches the detail.
  - **Double click** sends one request (FR-007).
  - **Not found**: unknown id (404) and malformed id (400) → "Schedule not found" + link.
  - **Refresh fails while data is shown (FR-005)**: the same banner and out-of-date marking. The lifecycle buttons stay usable, since the server's answer is final.
  - **Polling with fake timers (FR-027)**:
    - only a pending run due in 90 s → 0 calls for the first 60 s, then one wake-up at about 91 s;
    - a `running` run → 3 s polling, and expanded rows stay expanded across refreshes;
    - a hidden tab stops polling.
- [X] T035 [P] [US2] Write `apps/web/src/features/schedule-detail/components/ResultViewer.test.tsx`:
  - one success result per task type, rendered with the fields of spec US2-AS3;
  - the Raw toggle shows JSON;
  - a result that does not parse shows Raw only.
- [X] T036 [P] [US2] Write `apps/web/src/features/schedule-detail/safe-rendering.test.tsx` (SC-012, research R12). Render the detail page with:
  - an EMAIL payload (`isHtml: true`, body `<script>…</script><img src=https://example.com/x.png onerror=…>`);
  - a FILE_READ result whose preview holds HTML;
  - a `lastError.message` holding markup.
  Assert that the text is visible, that `container.querySelector("script, img, iframe")` is null, and that "HTML source" labels the body.

### Implementation for User Story 2 — backend (cron preview)

- [X] T037 [US2] Create `packages/contracts/src/schedules/cron-preview.ts` with `CronPreviewQuerySchema` and `CronPreviewResponseSchema` (with types).
  - In `packages/contracts/src/schedules/requests.ts`, export the existing timezone and cron-expression rules as `TimezoneSchema` and `CronExprSchema` and reuse them. Behaviour must not change: the existing `requests.unit.test.ts` stays green.
  - Export everything from `packages/contracts/src/index.ts`.
  Makes T027 pass.
- [X] T038 [US2] Add the application pieces:
  - the `CronDescriber` port and `CRON_DESCRIBER` in `packages/application/src/ports/cron-describer.ts`;
  - `StubCronDescriber` in `packages/application/src/testing/stub-cron-describer.ts`;
  - exports from `packages/application/src/index.ts` and `packages/application/src/testing/index.ts`, including `describeCronDescriberContract`.
  Makes T028 pass.
- [X] T039 [US2] Implement `PreviewCron` in `packages/application/src/use-cases/schedules/preview-cron.ts` (research R3, contracts/ports.md): a plain class with no decorators, which throws domain `InvalidCronExpressionError`. Export it with its types from `packages/application/src/index.ts`. Makes T029 pass
- [X] T040 [US2] Implement `CronstrueDescriber` in `packages/infrastructure/src/time/cronstrue-describer.ts`: `use24HourTimeFormat: true`, `verbose: false`, `throwExceptionOnParseError: true`, with a catch that falls back to the trimmed expression. Export it from `packages/infrastructure/src/index.ts`. Makes T030 pass
- [X] T041 [US2] Wire the endpoint in `apps/api`:
  - `apps/api/src/schedules/cron-preview.controller.ts`: `@Controller(\`${API_PREFIX}/cron-preview\`)`, `@Get()` with `ZodValidationPipe(CronPreviewQuerySchema)`, sets `Cache-Control: no-store`, calls `PreviewCron` and presents with `presentCronPreview` (ISO strings);
  - `presentCronPreview` in `apps/api/src/schedules/presenters.ts`;
  - in `apps/api/src/composition/schedules.module.ts`: `CRON_DESCRIBER` → `new CronstrueDescriber()`, and `PreviewCron` via `useFactory` from `CRON_CALCULATOR`, `CRON_DESCRIBER`, `CLOCK` and `SCHEDULE_DEFAULTS.timezone`. Register the controller.
  Makes T031 pass.
- [X] T042 [US2] Document the endpoint in OpenAPI:
  - `apps/api/src/http/openapi-schemas.ts`: the `CronPreviewResponse` component from the contracts schema;
  - `apps/api/src/http/openapi.ts` and `@ApiQuery`/`@ApiResponse` decorators on the controller: the path under tag `schedules`, with 200 and 400 (`VALIDATION_ERROR`, `INVALID_CRON_EXPRESSION`);
  - extend `apps/api/src/http/openapi.unit.test.ts` to assert that the path and component are present.

### Implementation for User Story 2 — web

- [X] T043 [P] [US2] Implement `apps/web/src/services/cron.service.ts` (`previewCron(expr, tz, count = 5)`) and add `getSchedule`, `listRuns`, `pauseSchedule`, `resumeSchedule` and `cancelSchedule` to `apps/web/src/services/schedules.service.ts`. Makes T032 pass
- [X] T044 [US2] Implement `apps/web/src/shared/hooks/use-cron-preview.ts` (research R10), after T043 (`previewCron`):
  - `useQuery({ queryKey: cronKeys.preview(expr, tz, count), enabled, staleTime: 60_000, retry: false })`;
  - it returns a discriminated state: `idle`, `loading`, `ready`, `invalid` (with reason) or `unavailable`.
- [X] T045 [P] [US2] Implement `apps/web/src/features/schedule-detail/lib/action-availability.ts`. Makes T033 pass
- [X] T046 [US2] Implement `apps/web/src/features/schedule-detail/hooks/use-schedule.ts` and `use-runs.ts` (contracts/web-ui.md §4):
  - the `detail(id)` and `runs(id, page)` queries;
  - `refetchInterval` from `nextRefetchDelay` over `runInProgress` across `latestRuns` ∪ the shown runs;
  - `refetchIntervalInBackground: false`;
  - `retry` off for 404 and 400.
- [X] T047 [US2] Implement `apps/web/src/features/schedule-detail/hooks/use-lifecycle-action.ts`:
  - one `useMutation` per action;
  - on success, `setQueryData(detail(id))` from the returned summary, invalidate `detail(id)` and `lists()`, and show a toast;
  - on a 409 or 404, a toast plus inline `describeError`, and the same invalidation (FR-026);
  - `isPending` disables the buttons.
- [X] T048 [P] [US2] Implement `apps/web/src/features/schedule-detail/components/ScheduleHeader.tsx` (id + copy, type, status badge) and `LifecycleActions.tsx`:
  - buttons from `action-availability`;
  - Cancel in an `AlertDialog` with the FR-025 text.
- [X] T049 [P] [US2] Implement `apps/web/src/features/schedule-detail/components/DefinitionCard.tsx` and `PayloadView.tsx`:
  - timing, with the cron description from `useCronPreview`, enabled only for cron timing;
  - source and key, overrides, created and next run;
  - the payload per type as plain text: EMAIL body in `CodeBlock`, labelled "HTML source" when `isHtml`; FORM_FILL tables + output `CodeBlock`; FILE_IMPORT file list; FILE_READ fields;
  - no `dangerouslySetInnerHTML` (the lint guard).
- [X] T050 [P] [US2] Implement `apps/web/src/features/schedule-detail/components/RunsTable.tsx` and `AttemptsTable.tsx` with TanStack Table:
  - planned time, status, attempts, last error ("code: message"), cancel-reason label;
  - an expand button with `aria-expanded`, its state kept in a `Set<runId>`;
  - attempts: #, due, started, finished, `formatLag`, outcome badge, error code, correlation id + copy.
- [X] T051 [P] [US2] Implement `apps/web/src/features/schedule-detail/components/ResultViewer.tsx`:
  - `TaskResultSchemas[type].safeParse` → the per-type layout (spec US2-AS3);
  - a Raw toggle with `CodeBlock`;
  - an unparseable result shows Raw only.
  Makes T035 pass.
- [X] T052 [US2] Implement `apps/web/src/features/schedule-detail/pages/ScheduleDetailPage.tsx` and wire `/schedules/:id` in `router.tsx`:
  - the `?runsPage` param;
  - loading skeletons;
  - "Schedule not found" for `SCHEDULE_NOT_FOUND` or `VALIDATION_ERROR` on the id;
  - `ErrorState` otherwise;
  - when `isError && data` (a background refresh failed), `ErrorState` as a banner and the definition and runs marked out of date with the last success time (FR-005);
  - the live region.
  Makes T034 and T036 pass.

**Checkpoint**: US1 and US2 work alone. `pnpm test:e2e` (cron preview) and `pnpm test:contract` are green.

---

## Phase 5: User Story 3 - Create a schedule with a form that adapts (Priority: P2)

**Goal**: the create form. Fields per task type, Once or Recurring timing with a live preview, advanced settings, validation with the contracts schemas, server errors mapped to fields, uploads for import, a per-form idempotency key, and a leave guard (FR-030–FR-040).

**Depends on**: US2's T037–T044 (preview endpoint, `cron.service`, `useCronPreview`).

**Independent Test**: create a one-off and a recurring schedule of each type from the form. Each lands on its detail screen. The first previewed time equals `nextRunAt`. Invalid input is caught next to its field before sending (quickstart §2.2).

### Tests for User Story 3 (write first, must fail)

- [X] T053 [P] [US3] Write `apps/web/src/shared/schedule-form/to-request.test.ts` (data-model §3.1–3.2):
  - per type, the form values map to the exact request body;
  - empty `cc`/`bcc`/advanced values are left out;
  - `localDateTime` → UTC ISO;
  - cron sends `cronExpr` + `timezone` and no `scheduleAt`;
  - form-fill `data` is keyed by row key, and an empty optional value is left out;
  - `outputJson` is parsed;
  - upload and path files map to `{ fileRef }` / `{ path }`.
- [X] T054 [P] [US3] Write `apps/web/src/shared/schedule-form/issue-paths.test.ts`: every mapping in data-model §3.3, including `payload.to[3]` → `payload.to`, `payload.data.amount` → the row id of "amount", root timing → `timing.kind`, and unmatched → `root`
- [X] T055 [P] [US3] Write `apps/web/src/shared/schedule-form/resolver.test.ts` (research R6, SC-007):
  - each UI-only check of data-model §3.4 blocks, except "preview unavailable";
  - for every rule the contracts schemas enforce, an invalid value is reported on the right form field: required, length, range, email format, relative path, 1–20 files, 5-field cron, IANA zone, maxAttempts and timeoutMs bounds, unknown placeholder and data type mismatch;
  - with `mode: "push"`, an invalid `idempotencyKey` and `source` are reported;
  - with `mode: "push"`, a one-off time in the past gives a warning and does **not** block (US4-AS5). With `mode: "create"`, it blocks.
- [X] T056 [P] [US3] Write `apps/web/src/services/files.service.test.ts` and add `createSchedule` tests to `schedules.service.test.ts`:
  - **upload**: a multipart body with field `UPLOAD_FIELD` and no explicit Content-Type, parsed with `UploadFilesResponseSchema`; 413 and 415 become `ApiError`;
  - **create**: sends the `Idempotency-Key` header; 201 → `replayed: false`; 200 with `Idempotent-Replayed: true` → `replayed: true`.
- [X] T057 [P] [US3] Write `apps/web/src/shared/schedule-form/components/FormFillFields.test.tsx` (Clarifications Q4):
  - add a required `number` row "amount" → a labelled number input appears, and leaving it empty is an error;
  - renaming the row keeps its value;
  - retyping it to `boolean` clears a value that no longer fits;
  - a duplicate or empty key → an error on the row and no data input;
  - removing a row removes its input;
  - it opens prefilled with a working example.
- [X] T058 [P] [US3] Write `apps/web/src/shared/schedule-form/components/TimingFields.test.tsx` with fake timers and a mocked `previewCron`:
  - no request while typing; one request 400 ms after the last keystroke;
  - an answer for an older rule is never shown (FR-034a);
  - the states: Calculating…, the description + 5 times with both zones named, Invalid (blocks submit), Unavailable (allows submit);
  - the timezone select lists `Asia/Ho_Chi_Minh` first;
  - Once: a past datetime is refused.
- [X] T059 [P] [US3] Write `apps/web/src/shared/schedule-form/components/FileImportFields.test.tsx`:
  - selecting 2 files uploads once and lists both with their sizes;
  - a 415 shows the reason and adds none;
  - a relative path row can be added;
  - submit is blocked while the upload is in flight;
  - a file can be removed.
- [X] T060 [P] [US3] Write `apps/web/src/features/create-schedule/CreateSchedulePage.test.tsx`:
  - **Type switch**: changes the payload fields and keeps the timing and advanced values (FR-030).
  - **Validation**: an invalid email and an empty subject both show, and no request is sent.
  - **Server errors**: a 400 with `details` maps to fields; an unmatched path goes to the form alert; the input is kept (FR-037).
  - **Success**: navigates to `/schedules/:id` with a "Schedule created" toast; a replay toasts "Already created".
  - **Double click (FR-007)**: two quick clicks on Submit send exactly one POST. The button is disabled and reads "Creating…" while the request is in flight.
  - **Idempotency key (R7)**: two submits of one form after a network failure send the same `Idempotency-Key`; "Create another" sends a new one; a 409 `IDEMPOTENCY_KEY_CONFLICT` shows the message with "Start a new form".
  - **Leave guard**: navigating away while dirty asks for confirmation (FR-040).

### Implementation for User Story 3

- [X] T061 [US3] Implement `apps/web/src/shared/schedule-form/form-values.ts`: the values model (data-model §3), defaults per type (including the form-fill example), `switchType(values, type)` and `emptyFormValues()`
- [X] T062 [US3] Implement `apps/web/src/shared/schedule-form/to-request.ts` (`toCreateRequest`, `toPushRequest`) and `issue-paths.ts` (`issuePathToField(path, values)`). Make T053 and T054 pass
- [X] T063 [US3] Implement `apps/web/src/shared/schedule-form/resolver.ts`, a React Hook Form `Resolver`:
  - the UI-only checks. The past-time check blocks only in create mode. In push mode it goes to a non-blocking warning (data-model §3.4);
  - then `createScheduleRequestSchemas(DEFAULT_SCHEDULE_LIMITS).createByType[type]`, or `pushByType` in push mode, `safeParse` on the mapped request;
  - issues mapped with `issuePathToField`;
  - it also exports `applyServerErrors(form, apiError)` for 400 details.
  Makes T055 pass.
- [X] T064 [P] [US3] Implement `apps/web/src/services/files.service.ts` (`uploadFiles`) and add `createSchedule(body, idempotencyKey)` to `apps/web/src/services/schedules.service.ts`, using `requestWithMeta` and the `IDEMPOTENCY_KEY_HEADER` / `IDEMPOTENT_REPLAYED_HEADER` constants. Makes T056 pass
- [X] T065 [P] [US3] Implement the simple field components in `apps/web/src/shared/schedule-form/components/`:
  - `TaskTypeFields.tsx`: the type choice + dispatch to the type fields;
  - `FileReadFields.tsx`;
  - `EmailFields.tsx`: recipient token lists for to/cc/bcc, subject, body textarea, HTML checkbox;
  - `AdvancedFields.tsx`: collapsed, maxAttempts and timeoutMs.
  Every field gets a `Label` and an error message slot.
- [X] T066 [P] [US3] Implement `apps/web/src/shared/schedule-form/components/FileImportFields.tsx`:
  - upload on select via a `useMutation` on `uploadFiles`;
  - the file list with remove;
  - add-path rows;
  - format and dataset;
  - an in-flight flag read by the resolver.
  Makes T059 pass.
- [X] T067 [P] [US3] Implement `apps/web/src/shared/schedule-form/components/FormFillFields.tsx`:
  - a `useFieldArray` of rows (key, type, required, default; add, remove, reorder);
  - data inputs generated per valid row, keyed by `rowId`, with retype clearing through `matchesFieldType`;
  - an output-shape JSON textarea with syntax errors.
  Makes T057 pass.
- [X] T068 [US3] Implement `apps/web/src/shared/schedule-form/components/TimingFields.tsx` and `CronPreview.tsx`:
  - Once/Recurring;
  - a datetime-local input with `min`;
  - the rule input and timezone select (`timezoneOptions`);
  - `useDebouncedValue` + `useCronPreview`;
  - the four preview states with both zones (`formatInstant`).
  Makes T058 pass.
- [X] T069 [US3] Implement `apps/web/src/features/create-schedule/hooks/use-create-schedule.ts`:
  - the form's idempotency key in `useState(() => crypto.randomUUID())` with `resetKey()`;
  - a `useMutation` calling `createSchedule`;
  - on settle, invalidate `scheduleKeys.lists()`.
- [X] T070 [US3] Implement `apps/web/src/features/create-schedule/hooks/use-leave-guard.ts`:
  - React Router `useBlocker` (spike first, research R16) plus `beforeunload` while dirty and not submitted;
  - confirmation through `AlertDialog`;
  - fallback if `useBlocker` is missing in the installed version: `beforeunload` only, recorded in research R16.
- [X] T071 [US3] Implement `apps/web/src/features/create-schedule/pages/CreateSchedulePage.tsx` and wire `/schedules/new` in `router.tsx`:
  - `useForm({ resolver, defaultValues: emptyFormValues() })`;
  - the fields in the contracts/web-ui.md §5.3 order;
  - submit → navigate + toast. Submit is disabled while `isSubmitting` or the mutation is pending (FR-007);
  - `applyServerErrors` on a 400;
  - the conflict message with "Start a new form";
  - the leave guard.
  Makes T060 pass.

**Checkpoint**: US1–US3 work. A schedule created from the form appears in the list and on its detail screen.

---

## Phase 6: User Story 4 - Demonstrate idempotent push (Priority: P3)

**Goal**: the push simulator. A prefilled push, a send count and mode, a results table in sending order, a summary with a verdict, and conflict on reuse with changed input (FR-050–FR-056).

**Depends on**: US3's `shared/schedule-form/` (T061–T068).

**Independent Test**: with a fresh key, 10 sends one after another and then 20 at once both give exactly 1 created and N−1 replayed, all to one schedule. Changed input with the same key → conflict and no new schedule (quickstart §2.5).

### Tests for User Story 4 (write first, must fail)

- [X] T072 [P] [US4] Write `apps/web/src/features/push-simulator/lib/simulation.test.ts` (data-model §7):
  - outcome derivation from status, header and code, for 202, 200+replayed, 200 without the header (→ error), 409 conflict, 409 other code, 400, 500 and network (0);
  - `summarize`: counts, `distinctSchedules` and `guaranteeHeld`, including the "no schedule created" case.
- [X] T073 [P] [US4] Add `pushOnce` tests to `apps/web/src/services/schedules.service.test.ts`:
  - it never throws for an HTTP answer;
  - the correlation id comes from the echoed header or the envelope;
  - `scheduleId` is set for created and replayed answers;
  - `index` is preserved.
- [X] T074 [P] [US4] Write `apps/web/src/features/push-simulator/PushSimulatorPage.test.tsx`:
  - **Prefill**: a valid request, a key matching `sim-<uuid>`, count 5, mode one after another.
  - **One after another**: the requests are strictly serialized (the mock resolves one at a time) → rows 1 created, 2–5 replayed, and the verdict "Idempotency held".
  - **All at once**: all N are sent before any answer, and answers resolve in shuffled order → the table is still in sending order, with exactly 1 created.
  - **Busy (FR-007)**: Send, Count, Mode and New key are disabled while a batch is in flight. A second click on Send starts no second batch.
  - **Conflict**: changing the subject with the same key → conflict rows.
  - **Replay after the time has passed (US4-AS5)**: send once, then advance the fake clock past `scheduleAt` and send again with the same key and input. The Send button is enabled, the warning is shown, and the mocked 200 + `Idempotent-Replayed: true` gives a "replayed" row.
  - **New key**: clears the results.
  - **Invalid input**: an invalid source blocks the send.
  - **Count**: limited to 1–20.
  - **Links**: the schedule link points at `/schedules/:id`.

### Implementation for User Story 4

- [X] T075 [US4] Implement `apps/web/src/features/push-simulator/lib/simulation.ts`: `deriveOutcome(status, headers, errorCode)` and `summarize(answers)`. Makes T072 pass
- [X] T076 [US4] Add `pushOnce(body, index): Promise<PushAnswer>` to `apps/web/src/services/schedules.service.ts`. It uses `requestWithMeta`, catches `ApiError`, and maps through `deriveOutcome`. Makes T073 pass
- [X] T077 [US4] Implement `apps/web/src/features/push-simulator/hooks/use-push-simulation.ts`:
  - one `useMutation` per batch;
  - sequential mode awaits each `pushOnce`;
  - concurrent mode builds all N promises, then `Promise.all`;
  - answers stored by index;
  - on settle, invalidate `scheduleKeys.lists()`;
  - `newKey()` regenerates the key and clears the answers.
- [X] T078 [P] [US4] Implement `apps/web/src/features/push-simulator/components/SimulatorControls.tsx` (key + New key, source, count 1–20, mode; every control disabled while the batch mutation is pending, FR-007), `ResultsTable.tsx` (TanStack Table; #, outcome badge, HTTP status, schedule link, correlation id + copy, error code) and `SimulationSummary.tsx` (the counts + verdict text from contracts/web-ui.md §5.4)
- [X] T079 [US4] Implement `apps/web/src/features/push-simulator/pages/PushSimulatorPage.tsx` and wire `/push-simulator` in `router.tsx`:
  - `useForm` with the shared resolver in push mode;
  - prefill per research R11: `dashboard-sim`, an EMAIL to `demo@example.test`, now + 10 min;
  - the shared field components, Send and the results.
  Makes T074 pass.

**Checkpoint**: all four stories work independently.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T080 [P] Add the Bruno requests:
  - `api-collection/schedules/cron-preview.bru` (`0 8 * * 1-5`, Asia/Ho_Chi_Minh, asserting 200 and 5 occurrences);
  - `api-collection/errors/cron-preview-invalid.bru` (`0 0 31 2 *`, asserting 400 `INVALID_CRON_EXPRESSION`).
  Follow the existing file style.
- [X] T081 [P] Update `README.md`:
  - a "Dashboard" section: the screens, the dev URL `:5173`, the push simulator walkthrough, and the polling behaviour in one paragraph;
  - the `GET /api/cron-preview` row in the API table with an example.
- [X] T082 [P] Apply the research R18 deviations to the reference docs:
  - `docs/api-contract.md` §3: the endpoint row + a short section;
  - `docs/architecture.md` §10: routes, `shared/schedule-form/`, the list polling only while work is in progress, the due-time rule, and the detail description from the preview;
  - `docs/architecture.md` §11: web fake-timer tests, no browser e2e.
- [X] T083 Accessibility pass (research R17, SC-011):
  - check that every web test file queries inputs by label or role;
  - add any missing `Label`;
  - check that the dialogs trap focus and close on Esc, that run expand buttons expose `aria-expanded`, and that the live regions exist on the list and the detail screen.
  Fix it in place, without weakening any test.
- [X] T084 Run the full gates: `pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test`, with both engines' contract suites included. Then `docker compose up --build` and confirm all six services are healthy, then `SCHEDULER_ENGINE=db docker compose up --build`. Fix the causes; never weaken tests, lint or architecture rules
- [X] T085 Run the [quickstart.md](./quickstart.md) §2 manual walkthrough on the compose stack, on both engines:
  - record each success criterion's result (SC-001–SC-012), with timings, interaction counts and Network-tab observations, in a short "Validation" note at the end of `specs/005-web-dashboard/quickstart.md`;
  - turn any failure into a fix task here before closing.
- [X] T087 Fix the stale upstream address in `apps/web/nginx.conf` (found by T085 on 2026-12-07). After `SCHEDULER_ENGINE=db docker compose up --build` recreates `api`, every proxied `/api` call returns 502 until `web` restarts, because nginx resolved `api` only at startup.
  - Fix: add `resolver 127.0.0.11 valid=10s ipv6=off;` (Docker's embedded DNS), then `set $api_upstream http://api:3000;` and `proxy_pass $api_upstream;` in the proxied location. Keep the same paths, headers and `X-Correlation-Id` forwarding. Because the variable carries no URI, the request URI is passed unchanged.
  - Verify: `docker compose up --build -d`, then `SCHEDULER_ENGINE=db docker compose up --build -d` **without** restarting `web`. `curl :5173/api/cron-preview?...` must return 200, and `/ready` through `:5173` must name `db`.
- [X] T086 Set `specs/005-web-dashboard/spec.md` **Status** to `Implemented`

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: none. T001 first.
- **Foundational (Phase 2)**: needs Setup. It **blocks every story**.
- **US1 (Phase 3)**: needs Foundational only.
- **US2 (Phase 4)**: needs Foundational only. The backend tasks T037–T042 are independent of
  the web tasks T043–T052, except that T044 needs T037's types and T043's `previewCron`.
- **US3 (Phase 5)**: needs Foundational and US2's T037–T044 (preview endpoint, service,
  hook).
- **US4 (Phase 6)**: needs US3's T061–T068 (the shared form). It needs no other US3 task.
- **Polish (Phase 7)**: needs the stories wanted in the release. T084 and T085 come last.

### Within each story

- The test tasks are written first and must fail.
- Pure libs before services; services before hooks; hooks before components; components
  before the page.
- `router.tsx` is edited by T016, T026, T052, T071 and T079. These are sequential edits of
  one file, so none of them is [P].
- `schedules.service.ts` and its test file are extended by T018/T021 (US1), T032/T043 (US2),
  T056/T064 (US3) and T073/T076 (US4), sequentially.

### Story completion order

```text
Setup → Foundational ─┬─ US1 (MVP)
                      └─ US2 (backend preview + detail) ── US3 (create) ── US4 (simulator)
```

US1 and US2 can proceed in parallel after Foundational.

---

## Parallel Examples

### Phase 2

```text
T006 http-client tests   T007 work-in-progress tests   T008 time/labels/error-message tests
then: T010 work-in-progress   T011 time   T012 labels + error-message   T013 debounce hook   T015 shared UI
```

### User Story 2

```text
Tests together: T027 contracts   T028 describer contract   T029 PreviewCron   T030 cronstrue   T031 api e2e
                T032 services    T033 availability         T034 page        T035 result viewer   T036 safe rendering
Backend chain:  T037 → T038 → T039 → T040 → T041 → T042
Web, parallel:  T043 services   T045 availability;  then T044 preview hook (needs T043)
then:           T048 header/actions   T049 definition/payload   T050 runs/attempts   T051 result viewer
```

### User Story 3

```text
Tests together: T053 to-request   T054 issue-paths   T055 resolver   T056 services
                T057 form-fill    T058 timing        T059 import      T060 page
Components in parallel after T061–T063: T065 simple fields   T066 import   T067 form-fill
```

---

## Implementation Strategy

### MVP first (User Story 1)

1. Phase 1 Setup → Phase 2 Foundational.
2. Phase 3 (US1): the list against the live API.
3. **Stop and validate**: quickstart §2.3. Schedules created through Bruno are visible,
   filterable and refresh only while due.

### Incremental delivery

1. + US2: the detail screen and lifecycle actions, plus the cron preview endpoint (its e2e
   test proves SC-006).
2. + US3: the create form (reuses the preview).
3. + US4: the push simulator (reuses the form).
4. Polish: docs, Bruno, accessibility, full gates, quickstart on both engines.

### Commits

Conventional Commits, small, ideally one task each. For example:
- `feat(web): add schedules list filters (T023)`;
- `feat(api): add GET /api/cron-preview (T041)`;
- `test(application): PreviewCron parity with CreateSchedule (T029)`.

---

## Notes

- [P] tasks touch different files and have no dependency on unfinished tasks.
- Every task names its file. The path shows the layer (Constitution workflow gate).
- Never weaken tests, lint or architecture rules to get green. Ask before deleting or
  rewriting existing tests (CLAUDE.md).
- No dependency beyond the five in research R4 without a stated reason added to `plan.md`.
- Time-dependent web logic takes `now` as a parameter or runs under fake timers. Backend time
  uses `FakeClock`.
