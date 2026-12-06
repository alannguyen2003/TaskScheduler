# UI contract: web dashboard

**Feature**: 005-web-dashboard | **Decisions**: research R5–R13, R15–R17

This is the observable contract of `apps/web`: routes, address parameters, service modules,
query keys and screen behaviour. Component tests assert against it. Every piece below lives
in **`apps/web`**, which imports only `@sta/contracts` from the workspace.

## 1. Routes (`src/app/router.tsx`)

| Path | Element | Notes |
|---|---|---|
| `/` | redirect → `/schedules` | the start screen (FR-001) |
| `/schedules` | `SchedulesListPage` | search params per data-model §4 |
| `/schedules/new` | `CreateSchedulePage` | declared before `:id` |
| `/schedules/:id` | `ScheduleDetailPage` | `?runsPage=<n>` (default 1) |
| `/push-simulator` | `PushSimulatorPage` | |
| `*` | `NotFound` (existing) | |

The navigation bar in `Layout` has the links Schedules, Create and Push simulator, plus the
existing readiness indicator. The active link carries `aria-current="page"`.

## 2. Service modules (`src/services/`)

All calls go through `http-client.ts`: `request` / `requestWithMeta` (research R15).
Components never call `fetch`.

| Module | Function | HTTP | Returns |
|---|---|---|---|
| `schedules.service.ts` | `listSchedules(params)` | `GET /api/schedules?…` | `ScheduleSummaryPage` |
| | `getSchedule(id)` | `GET /api/schedules/:id` | `ScheduleDetail` |
| | `listRuns(id, page)` | `GET /api/schedules/:id/runs?page=&pageSize=20` | `RunViewPage` |
| | `pauseSchedule(id)` / `resumeSchedule(id)` / `cancelSchedule(id)` | `PATCH …/pause\|resume\|cancel` | `ScheduleSummary` |
| | `createSchedule(body, idempotencyKey)` | `POST /api/schedules` + `Idempotency-Key` | `{ schedule: ScheduleSummary, replayed: boolean }` |
| | `pushOnce(body, index)` | `POST /api/schedules/push` | `PushAnswer` (never throws for an HTTP answer; data-model §7) |
| `files.service.ts` | `uploadFiles(files)` | `POST /api/files` (multipart, field `UPLOAD_FIELD`) | `UploadFilesResponse` |
| `cron.service.ts` | `previewCron(expr, tz, count = 5)` | `GET /api/cron-preview?…` | `CronPreviewResponse` |
| `health.service.ts` | unchanged | | |

Every response body is parsed with its contracts schema. A shape mismatch is a bug and
surfaces as an error state.

## 3. Query keys (`src/services/query-keys.ts`)

```text
scheduleKeys.all            = ["schedules"]
scheduleKeys.lists()        = ["schedules", "list"]
scheduleKeys.list(params)   = ["schedules", "list", params]
scheduleKeys.details()      = ["schedules", "detail"]
scheduleKeys.detail(id)     = ["schedules", "detail", id]
scheduleKeys.runs(id, page) = ["schedules", "detail", id, "runs", page]
cronKeys.preview(e, tz, n)  = ["cron", "preview", e, tz, n]
systemKeys.*                  (unchanged)
```

**Invalidation**:

| Event | Invalidates |
|---|---|
| pause, resume or cancel (success or 409/404) | `detail(id)` (prefix, so runs too) and `lists()` |
| create (success or replay) | `lists()` |
| push batch settled | `lists()` |

Nothing else is invalidated (Constitution IX).

## 4. Refresh rules

| Query | `refetchInterval` | Background |
|---|---|---|
| `list(params)` | `nextRefetchDelay` over the page rows (`rowInProgress`; due = `nextRunAt`) | off |
| `detail(id)` and the shown `runs(id, page)` | `nextRefetchDelay` over `latestRuns` ∪ the shown runs (`runInProgress`; due = `nextAttemptAt ?? scheduledAt` of `pending`/`retrying` runs) | off |
| `cronKeys.preview` | none; `staleTime` 60 s | — |
| everything else | none; `staleTime` 10 s, no refetch on focus (existing defaults) | — |

The rules are in data-model §5. A polite live region shows "Updating every few seconds" or
"Up to date".

**Manual refresh**: the list has a Refresh button that refetches `list(params)` (FR-016).

## 5. Screen behaviour (what the tests assert)

### 5.1 Schedules list (`features/schedules-list/`)

- **Filters**:
  - Status, Type and Last run use Selects with an "Any" option;
  - Source is a text input, debounced 400 ms and written to the address only when valid;
  - Sort and page size use Selects;
  - "Clear filters" resets them.
- **Columns** (FR-011): Type, Status, Timing (one-off instant, or `cronExpr` + zone), Source,
  Last run (badge + time, or "No run yet"), Next run (or "—"), Created.
  - The first cell is a link to `/schedules/:id`.
- **Pagination**: Previous and Next, "Page x of y", total count.
- **States**:
  - loading: skeleton rows;
  - error: `ErrorState` with message, code, correlation id and Retry;
  - `filtered-empty`: "No schedules match these filters" + Clear filters;
  - `system-empty`: "No schedules yet" + Create;
  - `stale-error`: a refresh failed while data is shown → a banner with message, code,
    correlation id and Retry, and the rows marked "Last updated <time>" (FR-005).

### 5.2 Schedule detail (`features/schedule-detail/`)

- **Header**: id (copyable), type, status badge, the lifecycle actions allowed by
  data-model §6.
  - Every button is disabled while its request is in flight (FR-007).
  - Cancel opens an AlertDialog: "Cancel this schedule? This is final; pending runs will be
    cancelled."
- **Definition card**:
  - timing: a cron rule shows its description from `previewCron`, or "…" while loading;
  - source and idempotency key, when present;
  - overrides: max attempts and timeout;
  - created, next run.
- **Payload view per type**:
  - EMAIL: recipients, subject, body in `CodeBlock`, labelled "HTML source" when `isHtml`;
  - FORM_FILL: the field table, the data table, the output shape in `CodeBlock`;
  - FILE_IMPORT: the file list (`fileRef` or path), format, dataset;
  - FILE_READ: path, encoding, preview length.
- **Runs table**:
  - columns: planned time, status, attempts, last error (code: message), cancel reason
    (label);
  - paging through `?runsPage`;
  - each row has an expand button (`aria-expanded`). Expanded state is kept by run id across
    refreshes.
- **Attempts sub-table**: #, due, started, finished, lag (ms), outcome badge, error code,
  correlation id with a copy button.
- **Result viewer** (success runs): parsed with `TaskResultSchemas[type]`.
  - The layout follows spec US2-AS3.
  - A "Raw" toggle shows the JSON in `CodeBlock`.
  - A result that does not parse shows Raw only.
- **Refused action**: a toast and an inline alert in plain words (research R15), then the
  queries are invalidated.
- **Not found**: a `SCHEDULE_NOT_FOUND` or malformed id (`400`) shows "Schedule not found" +
  link to the list.
- **Refresh failed while data is shown** (FR-005): the same banner as the list's
  `stale-error`, with the definition and runs marked "Last updated <time>". The lifecycle
  buttons stay usable, since the server's answer is final.

### 5.3 Create schedule (`features/create-schedule/` + `shared/schedule-form/`)

- **Field order**:
  1. task type;
  2. type fields;
  3. timing: Once / Recurring, then the datetime-local, or rule + zone + preview;
  4. advanced settings (collapsed);
  5. Submit.
- **Validation**: data-model §3.3–3.4. Errors show under each field. A form-level alert holds
  `root` errors.
- **Preview** states: Calculating…, the description + 5 times, Invalid (blocks), Unavailable
  (does not block).
- **Submit**:
  - one `createSchedule` per click, with the form's key (research R7);
  - on success, navigate to `/schedules/:id` and toast "Schedule created" (or "Already
    created" on a replay).
- **Leave guard**: data-model §3, research R16.

### 5.4 Push simulator (`features/push-simulator/`)

- The same fields as create (`shared/schedule-form/`), plus key (with a "New key" button)
  and source.
- Count (1–20) and Mode (One after another / All at once).
- The Send button is disabled while a batch runs.
- **Results table**: #, outcome badge, HTTP status, schedule (link), correlation id, error
  code. It is in sending order.
- **Summary**: "Sent N · Created c · Replayed r · Conflict k · Error e · Distinct schedules
  d", plus a verdict:
  - "Idempotency held: one schedule for this key" when `guaranteeHeld`;
  - "Idempotency NOT held" otherwise.
  The verdict also says "no schedule created" when `created = 0` and `distinct = 0`.

## 6. Shared UI (`src/shared/`)

| Piece | Purpose |
|---|---|
| `ui/` (shadcn) | table, input, textarea, label, select, checkbox, dialog, alert-dialog, collapsible, tooltip, sonner, skeleton (+ the existing button, card, badge) |
| `ui/status-badge.tsx` | label + tone per status (FR-006) |
| `ui/code-block.tsx` | scrollable, collapsible `<pre>` with plain text only (FR-009) |
| `ui/copy-button.tsx` | copies the correlation id or schedule id |
| `ui/error-state.tsx` | message, code, correlation id, Retry (FR-004, FR-005) |
| `lib/time.ts`, `lib/labels.ts`, `lib/error-message.ts`, `lib/work-in-progress.ts` | research R13, data-model §6, R15, data-model §5 |
| `hooks/use-debounced-value.ts`, `hooks/use-cron-preview.ts` | research R10 (used by the form and detail) |
| `schedule-form/` | the field components, the values model, `toRequest`, the resolver, `issuePathToField` (used by create and the push simulator) |

## 7. Lint guard (`eslint.config.mjs`, `apps/web/**`)

`no-restricted-syntax` errors on these JSX attributes (research R12, SC-012):
- `dangerouslySetInnerHTML`;
- `srcDoc`.
