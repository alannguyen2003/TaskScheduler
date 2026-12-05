# Quickstart: validating the Scheduler Engine (003)

A run guide that proves the feature works end to end. Each scenario names the spec items it
covers. Details live in [data-model.md](./data-model.md) and [contracts/](./contracts/).

## Prerequisites

- Node.js 22, pnpm, Docker (Testcontainers and Compose).
- `pnpm install`, then `pnpm db:generate`.
- `.env` copied from `.env.example` (it now lists the 003 variables, per
  [contracts/configuration.md](./contracts/configuration.md)).

## 1. Automated checks (Definition of Done)

```bash
pnpm lint && pnpm lint:arch && pnpm typecheck
pnpm test:unit          # domain rules + use cases (FakeClock, SeededRandom, ScriptedExecutor)
pnpm test:contract      # in-memory suites (ExecutionQueries, repository, producer)
pnpm test:integration   # engine contract E1–E13 against BullMQ AND DB polling; migration 0002
pnpm test:e2e           # worker flows for both engines; api readiness and next-run-time
```

Expected: everything passes. Both `bullmq-scheduler.int.test.ts` and
`db-polling-scheduler.int.test.ts` must be green (SC-008). The integration run prints the
SC-001 timing sample (p95 start delay per engine).

## 2. Full stack, BullMQ engine

```bash
docker compose up --build -d
curl -s localhost:3000/ready            # {"status":"ready","checks":{"database":"ok","engine":{"name":"bullmq","status":"ok"}}}
```

**Scenario A — one-off runs on time (US1, FR-012, FR-015, FR-031)**

1. Create an `EMAIL` task due 10 seconds from now (`POST /api/schedules`, see the Bruno
   request `schedules/create-once`).
2. Wait 15 s, then `GET /api/schedules/{id}/runs`.

Expected:
- the run is `success`, with result `{"stub":true,"type":"EMAIL",...}`;
- there is one attempt with `dueAt` = the planned time, `startedAt` ≥ `dueAt`, `lagMs` < 2000
  and outcome `success`;
- `GET /api/schedules/{id}` shows `status: completed`.

**Scenario B — recurring schedule keeps firing (US3, FR-013, FR-022)**

1. Create a `FILE_READ` task with `cronExpr: "* * * * *"`.
2. Wait about 2½ minutes, then list its runs.

Expected: two or three `success` runs one minute apart, plus exactly one `pending` run at the
next minute. `nextRunAt` equals that run's time.

**Scenario C — trace a run (FR-033, SC-011)**

```bash
docker compose logs api worker | grep <scheduleId>
```

Expected: `schedule.created` (api) has the request's `correlationId`. Each worker
`run.attempt_started` record carries that value as `originCorrelationId`, and its own attempt
`correlationId`, which equals the attempt's `correlationId` in the runs view.

## 3. Engine switch with no lost work (US4, US5, SC-003)

```bash
docker compose stop worker
# create 3 one-off tasks due within the next 30 s (they stay pending)
SCHEDULER_ENGINE=db docker compose up -d --build api worker
curl -s localhost:3000/ready            # ..."engine":{"name":"db","status":"ok"}
```

Expected: within `RESYNC_INTERVAL_MS` (60 s) plus about 2 s after the worker starts, all 3
runs are `success`. Worker logs show `resync.completed` with `trigger: startup` and
`handedOff ≥ 3`. Runs that were due while the worker was down show a large `lagMs`. That is
expected: they are one-off, so the misfire rule never skips them.

## 4. Readiness reflects the engine (FR-035)

```bash
docker compose stop redis               # with SCHEDULER_ENGINE=bullmq
curl -s -o /dev/null -w "%{http_code}" localhost:3000/ready   # 503, checks.engine = down
# creating a task still answers 201; the run stays pending (schedule.handoff_failed in api logs)
docker compose start redis
```

Expected: `/ready` returns to 200. The pending run is handed off by the next periodic resync
and executes.

## 5. Graceful shutdown (US6, SC-010)

```bash
docker compose stop worker              # sends SIGTERM; stop_grace_period 40s
docker compose logs worker | tail
```

Expected: `app.shutdown_started`, `engine.stopped` (`drained: true`) and
`app.shutdown_completed` (`forced: false`), and the container exits with code 0. The stub
finishes instantly, so long-attempt cut-off (US6 scenario 2) is covered by the e2e test
`worker-shutdown.e2e.test.ts` using `ScriptedExecutor.hang()`.

## 6. Failure paths (US2, US4) — tests only

The running stack's stub always succeeds (spec assumption). Retry with backoff, permanent
failure, timeout, stalled recovery, overlap postponement and misfire skip are shown by:

| Behaviour | Test |
|---|---|
| Retry, then success / exhausted / permanent | `apps/worker/test/execution-flows.e2e.test.ts` (both engines), `execute-run.unit.test.ts` |
| Backoff windows 1–2 s, 2–4 s, 4–8 s | `retry-policy.unit.test.ts`, `execute-run.unit.test.ts` (FakeClock + SeededRandom) |
| Timeout, including an executor that ignores the signal | `execute-run.unit.test.ts` |
| Overlap skip and retry postponement; misfire `fire_once`/`skip` | `schedule-execution.unit.test.ts`, `execute-run.unit.test.ts` |
| Stalled recovery and late result discarded | `recover-stalled-runs.unit.test.ts`, `apps/worker/test/stall-recovery.e2e.test.ts` |
| Two workers, 200 runs, no duplicates (SC-002) | `apps/worker/test/two-workers.e2e.test.ts` (both engines) |
| Worker survives a database or Redis outage and resumes | `apps/worker/test/outage.e2e.test.ts` (both engines) |
| The api hands runs off to the real engine (create, pause, resume) | `apps/api/test/engine-handoff.e2e.test.ts` (both engines) |

## Run log

2026-12-05, `docker compose up --build`, both engines (T101):

- Sections 2–5 pass with `bullmq`, and scenarios A–C, section 3 (`bullmq → db`, startup resync
  `handedOff: 4`) and section 5 pass with `db`. The switch back `db → bullmq` was also checked.
- Measured: scenario A lag 41 ms (`bullmq`) and 275 ms (`db`); scenario B three runs one minute
  apart plus one `pending`; section 4 `/ready` 503 → 200, and the pending run executed by the next
  periodic resync; section 5 exit code 0 with `engine.stopped` `drained: true` on both engines.
- Mismatch fixed: the `/ready` bodies above showed an older shape (`{"ready":true,…}`). The
  response is `{"status":"ready","checks":{…}}` (001 readiness contract, unchanged by 003).

