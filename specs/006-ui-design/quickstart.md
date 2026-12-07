# Quickstart: validating the dashboard redesign

**Feature**: 006-ui-design | **Spec**: [spec.md](./spec.md) | **UI contract**: [contracts/web-ui-delta.md](./contracts/web-ui-delta.md)

This guide proves the redesign works and changed no behaviour. §1 is automated. §2 checks that
the requests are unchanged. §3 is the manual walkthrough per success criterion.

## 0. Prerequisites

- Feature 005 closed: its T085 walkthrough is done and its spec **Status** is `Implemented`
  (spec assumption).
- A baseline captured **before** any 006 code change, on the `main` commit the branch starts
  from:
  ```bash
  pnpm exec vitest list --project web > specs/006-ui-design/baseline-tests.txt
  ```
  It records the names of the web tests that pass today (SC-001). It is used in §1 and
  deleted before merge.
- The infrastructure running: `docker compose up -d postgres redis mailpit`, then
  `pnpm db:migrate && pnpm db:seed`, then `pnpm dev`.

## 1. Automated gates

```bash
pnpm lint && pnpm lint:arch && pnpm typecheck
pnpm test                       # every project; engine contract suites included
pnpm build
```

Expected:
- Everything is green.
- `pnpm exec vitest list --project web` contains every line of `baseline-tests.txt`.
- `git diff main -- 'apps/web/src/**/*.test.ts*'` lists **only new test files and additions**.
  No line of a 005 test is changed or deleted (SC-001, FR-003). Every test name in
  `baseline-tests.txt` still passes.
- New 006 tests pass:
  - `formatRelative`, `filterChips`, `summarizeForm`, `keyFigures` and `resultFigures` unit
    tests;
  - shell, list, create, detail and push component tests (contracts/web-ui-delta.md §2–§4).
- `pnpm lint:arch` is unchanged and green: `apps/web` imports only `@sta/contracts`.
- `apps/web/package.json` has no new dependency (`git diff main -- apps/web/package.json` is
  empty).

## 2. Same requests (SC-002, FR-002)

1. Open DevTools → Network (Fetch/XHR), and preserve the log.
2. Run the walkthrough below on the `main` build, then on the 006 build. Use the same seeded
   data and the same steps:
   1. open `/schedules` and wait 10 s;
   2. pick the Paused status;
   3. type `erp` in Source;
   4. open a schedule and page its runs;
   5. pause it, then resume it;
   6. create a recurring Email schedule (`0 8 * * 1-5`, Asia/Ho_Chi_Minh);
   7. run the push simulator with 5 sequential pushes.
3. Export both logs as HAR. Compare method + path + query + `Idempotency-Key` presence, in
   order.

Expected:
- the user-triggered calls are identical;
- the polling cadence is the same: 3 s while work is in progress, none while idle;
- one `GET /api/cron-preview` per typing pause; the summary panel adds **none**.

## 3. Manual walkthrough (per success criterion)

Run it on `docker compose up --build` (engine `bullmq`), and repeat steps a–c with
`SCHEDULER_ENGINE=db`.

| # | Check | Expected |
|---|---|---|
| a | **Shell** (US1): open each screen from the sidebar at 1,440 px | the current item is highlighted with `aria-current`; Schedules stays current on a detail page; the readiness indicator reads "API ready" in text; stop the api → "API unreachable" after Recheck |
| b | **Mobile shell** at 390 px | the sidebar is hidden; the menu button opens the overlay; choosing an item, Escape and clicking outside each close it; focus returns to the menu button |
| c | **List** (US2) | status buttons, chips and More filters behave per AS1–AS6. A URL with `?type=EMAIL&pageSize=50` shows both chips while More filters stays closed and reads "2 active" (AS3, FR-031). Hovering or focusing a time shows the exact time |
| d | **Create** (US3, SC-003) | a first-time reader creates a recurring File import schedule in under 2 minutes. The summary follows each change. Submitting an empty Advanced error opens Advanced. At 390 px, the Create schedule button stays at the bottom while scrolling |
| e | **Help** (SC-004) | ask someone who has not seen the app to read only the help for idempotency key, max attempts and timeout, then explain each in their own words |
| f | **Detail** (US4) | header, key figures and two columns at ≥ 1,280 px, stacked below. Tooltips on Pause, Resume and Cancel; Cancel still asks. Stop the api → the data dims with "Last updated …" and Retry |
| g | **Push** (US5) | 5 sequential, then 5 parallel: "Passed" with 1 created and 4 replayed. Change Subject without New key and send 2 → "Not passed" in text and colour. All controls are disabled while sending |
| h | **Widths** (SC-005) | at 360, 768, 1,280 and 1,920 px on every screen, there is no horizontal page scroll; tables scroll inside their card. A 200-character source or file path wraps or truncates with the full value available |
| i | **Keyboard** (SC-007) | with the mouse unplugged, operate every screen: skip link, sidebar, status buttons, chips, help popovers, type cards (arrow keys), disclosures, dialogs. Focus is always visible |
| j | **Accessibility scan** (SC-006) | run axe DevTools (or Lighthouse → Accessibility) on list, list-empty, create (both timings), detail, detail-not-found, push before and after a batch, and not-found: **0 serious or critical issues**. Set the screen to greyscale and check that every status and result still reads from its text or icon |
| k | **Reduced motion** (FR-072) | turn on "reduce motion" in the OS: the Refresh spinner, the pulse and the sidebar transition do not animate |
| l | **English** (FR-004) | with the browser language set to Vietnamese, every date, month and label is in English, and times are still in the browser zone |

Record the results (pass/fail, browser, date) in the PR description.
