# Data Model: Web Dashboard

**Feature**: [spec.md](./spec.md) | **Research**: [research.md](./research.md)

The feature adds **no table, column or migration**. The dashboard stores nothing of its own.
This document covers:
- §1–2: the one new server-side read model (the cron preview) and its rules;
- §3–7: the client-side view models the web app derives from existing contracts.

Schedule, run and attempt shapes are unchanged. See `packages/contracts/src/schedules/` and
`specs/002-schedule-api/data-model.md`.

---

## 1. Cron preview (new; server)

### 1.1 Use case `PreviewCron` (application)

| Field | Type | Rule |
|---|---|---|
| input `cronExpr` | string | 1–100 chars, exactly 5 fields (the same contracts rule as create) |
| input `timezone` | string? | an IANA name. When missing, `ScheduleDefaults.timezone` is used, as `SubmitSchedule` does |
| input `count` | int | 1–10, default 5 |
| output `cronExpr` | string | echoed, trimmed |
| output `timezone` | string | the resolved zone |
| output `description` | string | from `CronDescriber.describe` (never empty) |
| output `occurrences` | Date[] | exactly `count` instants, strictly increasing. `[0] = nextAfter(expr, tz, clock.now())`, `[i] = nextAfter(expr, tz, occurrences[i-1])` |

**Errors**:
- `CronCalculator.check` returns `syntax` or `timezone` → `InvalidCronExpressionError("syntax")`.
  A bad timezone is already refused by the contracts schema, so `timezone` is a defensive
  path only.
- `check` returns `no_future_occurrence`, or any `nextAfter` returns `null` before `count`
  is reached → `InvalidCronExpressionError("no future occurrence")`.

The messages are the same as `SubmitSchedule`'s, so the form shows one wording for both.

**Invariant (SC-006)**: for any `(expr, tz)` accepted by both, and the same clock instant,
`PreviewCron.occurrences[0]` equals `CreateSchedule`'s first `nextRunAt`.

### 1.2 Port `CronDescriber` (application) → adapter `CronstrueDescriber` (infrastructure)

```text
describe(expr: string): string   // never throws; falls back to the expression itself
```

The contract is in [contracts/ports.md](./contracts/ports.md).

### 1.3 HTTP shapes (contracts)

- `CronPreviewQuerySchema`: `{ cronExpr, timezone?, count }`, strict.
- `CronPreviewResponseSchema`: `{ cronExpr, timezone, description, occurrences: UtcTimestamp[] }`.

Details are in [contracts/http-cron-preview.md](./contracts/http-cron-preview.md).

---

## 2. Preview fixture set (SC-006, R2 spike)

### 2.1 Parity rules

These are checked at three levels:
- `PreviewCron` vs `CreateSchedule`, unit, with a FakeClock;
- the api e2e test, with an injected FakeClock;
- the describer spike, for the descriptions in §2.3.

| Rule | Zone | Why it is in the set |
|---|---|---|
| `0 8 * * 1-5` | Asia/Ho_Chi_Minh | weekday range, the default zone |
| `*/15 * * * *` | UTC | step |
| `0 0 1 * *` | Asia/Ho_Chi_Minh | month start |
| `0 0 29 2 *` | UTC | rare: next 5 span about 20 years |
| `30 2 * * *` | Europe/Berlin | DST gap. The skipped day must be absent, as `CronParserCalculator` drops it |
| `0 9 * * MON` | America/New_York | names, DST zone |

### 2.2 Refusals

| Rule | Expected |
|---|---|
| `0 0 31 2 *` | `INVALID_CRON_EXPRESSION` / `no future occurrence` |
| `61 * * * *`, `0 8 * * 1-5 *`, `L * * * *` | `INVALID_CRON_EXPRESSION` / `syntax`, or `VALIDATION_ERROR` for a field count other than 5 (contracts) |
| any rule with zone `Mars/Base` | `VALIDATION_ERROR` (`timezone`) |

### 2.3 Descriptions pinned by the spike

The R2 spike pins the cronstrue 3 output of every §2.1 rule
(`packages/infrastructure/src/time/cronstrue-describer.unit.test.ts`, cronstrue 3.61):

| Rule | Description |
|---|---|
| `0 8 * * 1-5` | At 08:00, Monday through Friday |
| `*/15 * * * *` | Every 15 minutes |
| `0 0 1 * *` | At 00:00, on day 1 of the month |
| `0 0 29 2 *` | At 00:00, on day 29 of the month, only in February |
| `30 2 * * *` | At 02:30 |
| `0 9 * * MON` | At 09:00, only on Monday |
| `*/2 * * * *` (quickstart) | Every 2 minutes |

Input cronstrue cannot read falls back to the trimmed expression.

---

## 3. Form values (web, `shared/schedule-form/`)

React Hook Form holds **form values** shaped for inputs. `toRequest(values)` maps them to a
contracts request body (research R6).

### 3.1 Common

| Form field | Input | Maps to request |
|---|---|---|
| `type` | segmented choice | `type` |
| `timing.kind` | `once` \| `cron` | which of `scheduleAt` / `cronExpr` is sent |
| `timing.localDateTime` | datetime-local string | `scheduleAt = new Date(local).toISOString()` (once only) |
| `timing.cronExpr` | text | `cronExpr` (trimmed; cron only) |
| `timing.timezone` | select (default `Asia/Ho_Chi_Minh`) | `timezone` (cron only) |
| `advanced.maxAttempts` | number or empty | `maxAttempts`, left out when empty |
| `advanced.timeoutMs` | number or empty | `timeoutMs`, left out when empty |
| push only: `idempotencyKey`, `source` | text | the same names |

Switching `type` replaces `payload.*` with that type's defaults and keeps `timing` and
`advanced` (FR-030).

### 3.2 Per type (`payload.*`)

| Type | Form fields | Request payload |
|---|---|---|
| `FILE_READ` | `path`, `encoding` (default `utf8`), `previewChars` (default 500) | `{ path, encoding, previewChars }` |
| `FILE_IMPORT` | `files: Array<{ kind: "upload"; fileRef; originalName; sizeBytes } \| { kind: "path"; path }>`, `format` (default `auto`), `dataset?` | `{ files: [{ fileRef } \| { path }], format, dataset? }` |
| `FORM_FILL` | `fields: Array<{ rowId; key; type; required; default? }>`, `data: Record<rowId, string \| number \| boolean \| null>`, `outputJson: string` | `{ template: { fields: [{ key, type, required, default? }], output: JSON.parse(outputJson) }, data: { [key]: value } }`. Empty optional values are left out (FR-031) |
| `EMAIL` | `to[]`, `cc[]`, `bcc[]` (token lists), `subject`, `body`, `isHtml` | `{ to, cc?, bcc?, subject, body, isHtml }`. Empty `cc` and `bcc` are left out |

**Form-fill rows → generated data inputs** (Clarifications Q4):
- `data` is keyed by `rowId`, not by `key`, so renaming a row keeps its value.
- A **retyped** row clears its value unless the value still fits the new type. The test is
  `matchesFieldType` from contracts.
- Rows with an empty or duplicate key get no data input. The row shows the problem
  (UI-only check).
- Generated inputs:
  - `string` → text;
  - `number` → number;
  - `boolean` → checkbox;
  - `date` → `<input type="date">`, which sends an ISO date.

### 3.3 Issue-path mapping (`issuePathToField`)

One table maps contracts and server issue paths to form fields:
- `payload.to[3]` → `payload.to`;
- `payload.template.output` → `payload.outputJson`;
- `payload.data.amount` → `payload.data.<rowId of "amount">`;
- `cronExpr` → `timing.cronExpr`;
- `scheduleAt` → `timing.localDateTime`;
- `""` (root timing rule) → `timing.kind`;
- anything unmatched → `root`.

The same table serves client validation and server `400` details (FR-036, FR-037).

### 3.4 UI-only checks (not expressible in contracts)

| Check | Field | Blocks submit |
|---|---|---|
| one-off time unparsable | `timing.localDateTime` | yes |
| one-off time ≤ now | `timing.localDateTime` | create: yes. Push: no; a warning only, because a replay of an existing key is never refused for its time (002 FR-021, US4-AS5) |
| `outputJson` is not valid JSON | `payload.outputJson` | yes |
| form-fill key empty or duplicated | `payload.fields[i].key` | yes |
| upload in flight | `payload.files` | yes |
| preview answered `INVALID_CRON_EXPRESSION` | `timing.cronExpr` | yes |
| preview unavailable (network) | none (notice only) | no (FR-034a) |

In push mode the server looks up the idempotency key before any time check. So a request
whose time has passed is still valid as a replay, and the form must let it be sent. A new
key with a past time is refused by the server (`SCHEDULE_IN_PAST`), and that refusal shows
in the results table like any other answer (FR-056).

---

## 4. List view state (web, `features/schedules-list/`)

| Param | Values | Default | Invalid value |
|---|---|---|---|
| `status` | `ScheduleStatus` | none | dropped |
| `type` | `TaskType` | none | dropped |
| `lastRunStatus` | `RunStatus` | none | dropped |
| `source` | `SourceNameSchema` | none | dropped |
| `sort` | `ScheduleSort` | `-createdAt` | default |
| `page` | int ≥ 1 | 1 | default. A page past the end → the last page |
| `pageSize` | 10 \| 20 \| 50 \| 100 | 20 | default |

**State transitions**:
- a filter or sort change → `page = 1`;
- clearing filters → the defaults;
- an empty result → `filtered-empty` if any filter is set, else `system-empty` (FR-014).

---

## 5. Work in progress (web, `shared/lib/work-in-progress.ts`)

| Predicate | True when |
|---|---|
| `runInProgress(run, now)` | `status = running`; or `status ∈ {pending, retrying}` and `(nextAttemptAt ?? scheduledAt) ≤ now` |
| `rowInProgress(summary, now)` | `lastRun?.status = running`; or `nextRunAt ≠ null` and `nextRunAt ≤ now` |
| `nextRefetchDelay(dues, inProgress, now)` | `3000` if anything is in progress. Otherwise `min(earliest future due − now + 1000, 3 600 000)`. Otherwise `false` |

**Used by**:
- the list: rows on the current page;
- the detail screen: `latestRuns` plus the shown runs page.

The tab-hidden pause comes from `refetchIntervalInBackground: false` (research R9).

---

## 6. Lifecycle action availability (web, `features/schedule-detail/`)

| Schedule status | Pause | Resume | Cancel (with confirm) |
|---|---|---|---|
| `active` | ✓ | — | ✓ |
| `paused` | — | ✓ | ✓ |
| `cancelled` | — | — | — |
| `completed` | — | — | — |

This mirrors 002 FR-030, FR-032 and FR-033 for display only. The server's `409` stays final
(FR-002, FR-026).

**Plain-words labels** (`shared/lib/labels.ts`):

| Cancel reason | Label |
|---|---|
| `USER_CANCELLED` | Cancelled by the user |
| `PAUSED` | Held by a pause, then replaced by the next occurrence |
| `OVERLAP_SKIPPED` | Skipped: the previous run was still running |
| `MISFIRE_SKIPPED` | Skipped: the system was down at the planned time |

Status labels are listed for schedule, run and attempt (FR-006), each with a badge tone.

---

## 7. Push simulation (web, `features/push-simulator/`)

| Entity | Fields |
|---|---|
| `SimulationRequest` | form values (§3) + `idempotencyKey`, `source`, `count` (1–20, default 5), `mode` (`sequential` \| `concurrent`) |
| `PushAnswer` | `index` (1-based sending order), `httpStatus` (0 = no answer), `outcome` (`created` \| `replayed` \| `conflict` \| `error`), `scheduleId?`, `correlationId`, `errorCode?` |
| `SimulationSummary` | `sent`, `created`, `replayed`, `conflict`, `error`, `distinctSchedules` (ids among created and replayed answers), `guaranteeHeld = created ≤ 1 ∧ distinctSchedules ≤ 1` |

**Outcome derivation** (FR-056):
- `202` → `created`;
- `200` with `Idempotent-Replayed: true` → `replayed`;
- `409` with code `IDEMPOTENCY_KEY_CONFLICT` → `conflict`;
- anything else → `error`.

A new send replaces the previous answers. "New key" generates `sim-<uuid>` and clears the
answers (FR-055, US4-AS8).
