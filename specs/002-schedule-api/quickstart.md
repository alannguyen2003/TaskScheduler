# Quickstart: validating the Schedule API (002)

This guide proves the feature end to end. It references the contracts instead of repeating
them:
- endpoints and shapes: [contracts/http-api.openapi.yaml](./contracts/http-api.openapi.yaml);
- payload rules: [contracts/task-payloads.md](./contracts/task-payloads.md);
- entities: [data-model.md](./data-model.md).

## Prerequisites

- The 001 prerequisites: Node.js 22, pnpm, Docker.
- A copied `.env`, with the new 002 variables optional
  (see [contracts/configuration.md](./contracts/configuration.md)).

## 1. Automated gate (Definition of Done)

```bash
pnpm install
docker compose up -d postgres redis mailpit
pnpm db:migrate                       # applies 0001_schedules on top of 0000_baseline
pnpm lint && pnpm lint:arch && pnpm typecheck
pnpm test                             # unit, contract, integration (Testcontainers), e2e
```

Expected:
- every command passes;
- `pnpm test:integration` (query level) and `pnpm test:e2e` (over HTTP) print the measured
  times of the 10k-schedule list check (SC-005). Each must be under 1000 ms.

## 2. Full stack

```bash
docker compose up --build             # then also: SCHEDULER_ENGINE=db docker compose up --build
```

`/ready` is `ready` with both engines. `GET /docs` lists the `schedules` tag with 8 operations.

## 3. Manual scenarios

The commands below use `curl` against `http://localhost:3000`. The same requests exist in the
Bruno collection under `api-collection/schedules/` and `api-collection/errors/`. Replace
`<future>` with an ISO time a few minutes ahead, for example `2026-12-31T01:00:00.000Z`.

| # | Scenario | Request | Expected |
|---|---|---|---|
| Q1 | Create a one-off task (US1-AS1) | `POST /api/schedules` with `{"type":"EMAIL","payload":{"to":["ops@example.test"],"subject":"Hi","body":"x"},"scheduleAt":"<future>"}` | `201`, `Idempotent-Replayed: false`, `status: active`, `nextRunAt` = `<future>`; the api log has `schedule.created` and `schedule.handed_off` with the same `correlationId` |
| Q2 | Recurring task with default timezone (US1-AS2/3) | `{"type":"FILE_READ","payload":{"path":"reports/a.csv"},"cronExpr":"0 8 * * 1-5"}` | `201`, `timing.timezone = Asia/Ho_Chi_Minh`, `nextRunAt` is the next weekday at `01:00:00.000Z` |
| Q3 | All violations at once (US1-AS8) | EMAIL with `"to":["nope"]`, `"subject":""` and an extra `"priority":1` | `400 VALIDATION_ERROR` with 3 `details` entries (`payload.to[0]`, `payload.subject`, `payload`) |
| Q4 | Path traversal (US1-AS9) | FILE_READ with `"path":"../../etc/passwd"` | `400 VALIDATION_ERROR`, path `payload.path`; nothing stored (`GET /api/schedules` total unchanged) |
| Q5 | Error codes (US1-AS4–7) | past `scheduleAt`; `"cronExpr":"0 0 30 2 *"`; `"type":"SMS"` | `SCHEDULE_IN_PAST`, `INVALID_CRON_EXPRESSION`, `UNSUPPORTED_TASK_TYPE` (all 400) |
| Q6 | Push and replay (US2-AS1/2) | `POST /api/schedules/push` with `idempotencyKey: "erp-1"`, `source: "erp"`, then the same body again | `202` then `200` with `Idempotent-Replayed: true` and the same `id`; the log has `schedule.replayed` and no second `schedule.handed_off` |
| Q7 | Conflict (US2-AS3) | the same key, a different `subject` | `409 IDEMPOTENCY_KEY_CONFLICT`; the original is unchanged |
| Q8 | List and filter (US3) | `GET /api/schedules?source=erp&sort=nextRunAt&pageSize=5` | only `erp` schedules, soonest first, `total` correct |
| Q9 | Detail and runs (US3-AS6/7) | `GET /api/schedules/{id}` and `/{id}/runs` | `payload` present; `latestRuns` has 1 `pending` run; runs page has that run with `attempts: []` |
| Q10 | Pause then resume before the time (US4-AS1/2) | `PATCH …/pause`, then `PATCH …/resume` | the first answers `status: paused`, `nextRunAt: null`; the second `status: active` with the same `nextRunAt`; `/runs` still shows exactly 1 run, `pending` |
| Q11 | Forbidden transition (US4-AS6) | `PATCH …/resume` on an active schedule | `409 INVALID_STATE_TRANSITION`, details `status=active`, `action=resume` |
| Q12 | Cancel (US4-AS5) | `PATCH …/cancel` | `status: cancelled`; the run is `cancelled` / `USER_CANCELLED`; a replay of its key returns `200` with `cancelled` |
| Q13 | Unknown and malformed id (US3-AS8) | `GET /api/schedules/0193a3f2-0000-7000-8000-000000000000`, `GET /api/schedules/abc` | `404 SCHEDULE_NOT_FOUND`, `400 VALIDATION_ERROR` |

Late-resume branches (a one-off due immediately; a recurring run cancelled with `PAUSED` and a
new occurrence created) depend on the passage of time. They are proven with `FakeClock` in the
`ResumeSchedule` unit tests, not manually.

## 4. Concurrency and hand-off failure

These checks are automated in e2e, and listed here so a reviewer can find them:
- `push-idempotency.e2e.test.ts`: 100 pushes with one key, 20 of them concurrent. Exactly 1
  schedule and 1 run exist, there is 1 hand-off, and there are 99 replays (SC-001).
- `handoff-failure.e2e.test.ts`: the scheduler provider is overridden by a failing
  `RecordingScheduler`. Create, push and resume still answer success, the runs are `pending`,
  and `schedule.handoff_failed` is logged (SC-007).
