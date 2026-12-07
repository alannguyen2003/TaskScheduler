# Quickstart: validate the web dashboard

**Feature**: [spec.md](./spec.md) | **Contracts**: [contracts/](./contracts/)

This guide proves the feature end to end. Automated checks come first. A manual walkthrough
then covers the success criteria that need a person and a real browser (research R14).

## 0. Prerequisites

- Node 22, pnpm, Docker running.
- `pnpm install`.
- For the walkthrough: `docker compose up --build`. This is the full stack. The web app is
  on <http://localhost:5173>, Mailpit on <http://localhost:8025>.
- To check both engines, repeat §2 with `SCHEDULER_ENGINE=db docker compose up --build`.

## 1. Automated gates (Definition of Done)

```bash
pnpm lint && pnpm lint:arch && pnpm typecheck
pnpm test:unit          # contracts, application (PreviewCron), infrastructure (CronstrueDescriber), web project
pnpm test:contract      # CronDescriber contract (stub + cronstrue); existing suites, incl. both engines
pnpm test:e2e           # includes apps/api/test/cron-preview.e2e.test.ts
pnpm test               # everything
```

Expected: all green.

| Check | Proves |
|---|---|
| `cron-preview.e2e.test.ts` | the preview's first occurrence equals the created schedule's `nextRunAt` for every fixture in data-model §2.1, including the DST zone (SC-006). The refusals in §2.2 return the documented codes |
| web component tests | polling starts and stops: fake timers plus a hidden or visible document (SC-005); no `script` or `img` is created from hostile content (SC-012); the simulator gives 1 created + N−1 replayed in both modes with shuffled answers (SC-008, mocked) |
| `pnpm lint` | `dangerouslySetInnerHTML` and `srcDoc` are refused in `apps/web` |

## 2. Manual walkthrough (compose stack)

Use the browser's devtools Network tab where a step counts requests.

### 2.1 Preview endpoint (API)

```bash
curl -s "http://localhost:3000/api/cron-preview?cronExpr=0%208%20*%20*%201-5&timezone=Asia/Ho_Chi_Minh" | jq
curl -s "http://localhost:3000/api/cron-preview?cronExpr=0%200%2031%202%20*" | jq   # 400 INVALID_CRON_EXPRESSION
```

Expected:
- the first call returns a description and 5 occurrences;
- the second returns the envelope with `details[0] = { path: "cronExpr", message: "no
  future occurrence" }`.

The same requests are in the Bruno collection: `schedules/cron-preview`,
`errors/cron-preview-invalid`.

### 2.2 Create (US3; SC-001, SC-006, SC-007)

1. Open `/schedules/new` and start a timer.
   - Pick **Email**, add a recipient, a subject and a body.
   - Choose **Once**, 5 minutes ahead, and submit.
   - Expected: you land on the detail screen with a "Schedule created" toast, in under 2
     minutes (SC-001).
2. New form: **File read**, path `hello.txt`, **Recurring**, rule `*/2 * * * *`, zone
   `Asia/Ho_Chi_Minh`.
   - Expected:
     - the preview shows "Every 2 minutes" and 5 times, each with both zones;
     - after submit, the detail screen's next run equals the first previewed time (SC-006).
3. Type `0 0 31 2 *`.
   - Expected: "This rule never fires", and Submit is blocked.
   - Type quickly through several rules: only the last one's preview appears (FR-034a).
4. **Email** with `not-an-email` and an empty subject → both errors show next to their
   fields, and no request is sent (Network tab). This covers SC-007.
5. **Form fill**:
   - add a required `number` row named `amount` → a number input "amount" appears;
   - put `{{missing}}` in the output → the placeholder error shows before submit;
   - retype `amount` to `boolean` → its value clears.
6. **File import**:
   - upload `samples/files/customers.csv` and `orders.json` → both are listed with their
     sizes;
   - try a `.exe` → the refusal reason shows and nothing is added.
7. Double-click Submit on a valid form → the list shows **one** new schedule (FR-038).
8. Fill a field, then click **Schedules** in the nav → the leave confirm appears (FR-040).

### 2.3 List (US1; SC-002, SC-004, SC-005)

1. Open `/schedules`. Starting from the default view, filter to failed email schedules from
   source `erp`. Use Bruno `schedules/push` with source `erp` beforehand if needed.
   - Count the interactions: at most 4 (SC-002).
   - Reload: the same view.
   - Copy the address into a new tab: the same view.
2. Put `?status=bogus&page=0` in the address → the default view, with no error page.
3. With the `*/2` schedule from §2.2 on screen, watch the Network tab:
   - the list stays silent until its next run time;
   - then it refreshes about every 3 s;
   - the last-run badge turns to success within 5 s of the run finishing (SC-004);
   - then it is silent again.
   Switch to another tab during the polling → requests stop. Switch back → they resume.
4. Pause every recurring schedule on the page, or filter to `status=paused`, so no shown
   next run falls within the next minute. Leave it for 60 s → 0 requests (SC-005).

### 2.4 Detail (US2; SC-003, SC-010, SC-012)

1. Open the one-off email schedule after it has run.
   - Expand the run: due, started, finished, lag (ms), outcome, correlation id (copyable).
   - The result shows the message id and the accepted recipients. Raw shows the JSON.
   - Compare with `GET /api/schedules/:id/runs` (SC-003).
2. Active schedule: **Pause** → status `paused`, next run "—", Resume offered.
   **Resume** → `active`. **Cancel** → a confirm dialog. Confirm → `cancelled`, pending runs
   "Cancelled by the user", no action left.
3. Open the same active schedule in two tabs. Cancel in tab A, then Pause in tab B → a
   plain-words refusal, and tab B refreshes to `cancelled` (SC-010).
4. Push (Bruno `schedules/push`) an email with
   `body: "<script>alert(1)</script><img src=https://example.com/x.png onerror=alert(2)>"`
   and `isHtml: true`. Open it.
   - Expected: the source is shown as text under "HTML source", no alert, and no request to
     example.com in the Network tab (SC-012).
5. Open `/schedules/00000000-0000-7000-8000-000000000000` → "Schedule not found" + link back.

### 2.5 Push simulator (US4; SC-008)

1. Open `/push-simulator` and keep the prefilled request.
   - Set Count 10, mode One after another, and Send.
   - Expected: row 1 Created (202), rows 2–10 Replayed (200), all with the same schedule
     link. The verdict reads "Idempotency held".
2. **New key**, mode **All at once**, Count 20, Send → exactly 1 Created and 19 Replayed, in
   sending order.
3. Change the subject, keep the key, and Send with Count 1 → Conflict
   (`IDEMPOTENCY_KEY_CONFLICT`). The list shows no new schedule.
3a. Set the time 1 minute ahead, Send with Count 1, wait 2 minutes, then Send again with the
    same key → "Replayed" (200), not refused for being in the past (US4-AS5).
4. Follow a schedule link → the detail screen shows source `dashboard-sim` and the key.
5. Mailpit (<http://localhost:8025>) receives one message per schedule when it runs, not one
   per request.

### 2.6 Keyboard and errors (SC-009, SC-011)

- Do §2.2 step 1 and §2.4 step 2 with the keyboard only (Tab, Enter, Space, Esc). Every field
  has a visible label.
- `docker compose stop api` → every screen shows "Cannot reach the system" + Retry, with a
  correlation id. The readiness indicator turns red. No stack trace is visible.
  Then `docker compose start api`.

## 3. Docs check

- `/docs` lists `GET /api/cron-preview` with `CronPreviewResponse`.
- The README has the endpoint and a "Dashboard" section.
- `docs/api-contract.md` and `docs/architecture.md` show the R18 deviations.

## Validation (T085, 2026-12-06)

Recorded by the implementing session. **The browser walkthrough of §2.2–§2.6 has not been run yet**:
the session had no browser. What was verified, and how:

| Item | Result | Evidence |
|---|---|---|
| §1 gates | `lint` (ESLint + Prettier with `--end-of-line auto`), `lint:arch`, `typecheck`: pass. `pnpm test`: 1 985–1 986 of 1 996 pass in the full run (9 skipped) | Two Redis-restart outage tests time out only in the full run (`readiness-engine.e2e`, `redis-health-indicator.int`): host load on Docker Desktop. Alone they pass (4/4 runs). Unrelated to 005 code |
| Compose, both engines | all six services healthy with `bullmq` and with `SCHEDULER_ENGINE=db`; `/ready` names the engine | `docker compose ps` |
| §2.1 preview endpoint | 200 with `Cache-Control: no-store`, the pinned description and increasing occurrences; `0 0 31 2 *` → 400, also through the web proxy (`:5173/api/…`) | curl |
| SC-006 parity | `occurrences[0]` = create's `nextRunAt` for `0 8 * * 1-5` (Asia/Ho_Chi_Minh), `*/2 * * * *` (UTC), `30 2 * * *` (Europe/Berlin), `0 9 * * MON` (America/New_York) on bullmq; the first two again on db | curl; also unit + api e2e with FakeClock |
| SC-008 (API level) | fresh key: 10 one after another → 1×202 + 9×200; 20 at once → 1×202 + 19×200; changed input with the same key → 409. One schedule per key. Same result on both engines | curl, the request shape the simulator sends |
| SC-007 | the resolver refuses every contracts rule on its field | `resolver.test.ts` |
| SC-004, SC-005 | polling only while work is in progress, one wake-up at the due time, paused when hidden | fake-timer tests (list, detail) |
| SC-009, SC-010 | plain-words message + code + reference; refused actions explained and refetched | page tests |
| SC-011 | inputs queried by label or role in every web test; dialogs keep focus and close on Esc; run expanders expose `aria-expanded`; live regions on list and detail | page tests (T083) |
| SC-012 | HTML/script content stays text; lint bans `dangerouslySetInnerHTML` and `srcDoc` | `safe-rendering.test.tsx`, ESLint |
| SC-001, SC-002, SC-003 (timings, interaction counts, Network tab) | **not measured** | needs the browser walkthrough of §2.2–§2.6 |

To close T085: walk §2.2–§2.6 in a browser on both engines and add the timings and Network-tab
observations for SC-001 to SC-005 here.

### Re-run (2026-12-07), API level, both engines

`docker compose up --build` (`bullmq`), then `SCHEDULER_ENGINE=db docker compose up --build`:
all six services healthy each time, and `/ready` names the engine. The same 20 scripted checks
ran on each engine. Requests were sent the way the dashboard sends them (contract shapes, the
web proxy for one call):

| Check | bullmq | db |
|---|---|---|
| `/ready` 200; SPA served on a deep link (`:5173/schedules/new`) | pass | pass |
| §2.1 preview 200 through the web proxy; `0 0 31 2 *` → 400 `no future occurrence` | pass | **fail → T087**, then pass after `docker compose restart web` |
| SC-006: create `*/2 * * * *` (Asia/Ho_Chi_Minh) `nextRunAt` = `occurrences[0]` | pass | pass |
| SC-007: invalid email → 400 on `payload.to[0]` and `payload.subject` | pass | pass |
| SC-003: a once email runs to `success` with attempts and timings; Mailpit receives exactly one message; the HTML/script body is stored verbatim (the web renders it as text, SC-012) | pass | pass |
| Pause → `paused` and next run null; Resume → `active`; Cancel → `cancelled`; SC-010 pause after cancel → 409 `INVALID_STATE_TRANSITION` | pass | pass |
| Unknown id → 404 `SCHEDULE_NOT_FOUND` with a correlation id (SC-009) | pass | pass |
| SC-008: 10 sequential → 1×202 + 9×200; 20 parallel → 1×202 + 19×200; one id per key; changed input → 409 `IDEMPOTENCY_KEY_CONFLICT` | pass | pass |
| List filter `type` + `lastRunStatus` + `source` → 200 | pass | pass |

**Failure found**: after the engine switch (§3), the api container is recreated with a new
address, but nginx in `web` resolved `api` once at startup. Every `/api` call through the
dashboard returns 502 until `web` is restarted. Fix task: T087.

**T087 fixed and verified (2026-12-07)**: `nginx.conf` now re-resolves `api` through Docker's DNS.
After `docker compose up --build -d` (bullmq), `/api/cron-preview` and `/docs` through `:5173` →
200. Then `SCHEDULER_ENGINE=db docker compose up --build -d` recreated `api` and left `web` running.
`:5173/api/cron-preview` → 200, `:5173/ready` names `db`, and the 20 checks pass (20/20).

**Not measured, accepted by the project owner on 2026-12-07** (browser only, no browser in the
session): SC-001 (time to create), SC-002 (interaction count), the Network-tab observations
for SC-004/SC-005, and the keyboard pass of §2.6. Their behaviour is covered by the automated
tests listed above; the human timings and counts were not taken. 005 was closed on that basis.
