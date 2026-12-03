# Quickstart run — 001 Foundation (T097)

This is evidence for feature 006: it records [quickstart.md](../quickstart.md) §1–§11 run end to
end on a clean checkout, once with each engine.

## Run conditions

| Item | Value |
|---|---|
| Date | 2026-12-03 |
| Host | Windows 11, Docker Engine 29.10.1 (Docker Desktop), host Node 24.14.1, pnpm 11.17.0 via Corepack; containers use `node:22-alpine` |
| Clean checkout | The work was not yet committed, so a `git clone` would not include it. The clean checkout was therefore an export of exactly what git would see: tracked files plus untracked, non-ignored files (`git ls-files -co --exclude-standard`). That is 266 files, with no `node_modules`, `dist`, `.env` or generated Prisma client. It was copied into an empty directory and started as its own Compose project (`-p sta-clean`) with fresh volumes. |
| Configuration | `cp .env.example .env`, nothing else |

## SC-001: time from clean checkout to six healthy services

The SC-001 target is under 10 minutes, excluding image and package download.

| Step | Wall clock |
|---|---|
| Export of the clean checkout | 7 s |
| `cp .env.example .env` + `docker compose up --build -d --wait` until all six services were healthy (base images and the pnpm store came from the local cache) | **109 s** |
| **Total** | **≈ 2 min: PASS** |

For §1 only (not part of SC-001): `pnpm install --frozen-lockfile` took 108 s using the local
store, and `pnpm test` took 96 s.

## Results

| § | Check | bullmq | db |
|---|---|---|---|
| 1 | `pnpm install` succeeds and generates the Prisma client | PASS | (engine-independent) |
| 1 | `pnpm lint && pnpm lint:arch && pnpm typecheck` exit 0 | PASS | (engine-independent) |
| 1 | `pnpm test`: 41 files, 224 tests passed; every Vitest project runs ≥ 1 test (T096) | PASS¹ | (engine-independent) |
| 2 | A forbidden import (`domain` → `infrastructure`) makes `pnpm lint:arch` exit 1 and print the file and rule `domain-only-self`; removing it brings back exit 0 | PASS | (engine-independent) |
| 3 | All six services healthy | PASS | PASS |
| 3 | Dashboard served on :5173, including the SPA fallback | PASS | PASS |
| 3 | The dashboard's readiness call (`/ready` through nginx) reports ready | PASS² | PASS² |
| 3 | `/docs` serves Swagger; the spec lists `/health` and `/ready` | PASS | PASS |
| 3 | Mailpit inbox on :8025 | PASS | PASS |
| 4 | `/health` returns 200 `{"status":"ok"}` with a generated UUID v7 `X-Correlation-Id` | PASS | PASS |
| 4 | `/ready` returns 200 with the configured engine; `demo-123` is echoed | PASS | PASS |
| 4 | An id containing a tab is replaced | PASS | PASS |
| 4 | Logs have exactly one `http.request_completed` per request carrying `demo-123` | PASS | PASS |
| 5 | postgres stopped: `/ready` 503 `SERVICE_UNAVAILABLE` with `checks.database` "down" | PASS | PASS |
| 5 | postgres stopped: `/health` still 200 in under 1 s | PASS | PASS |
| 5 | postgres back: `/ready` 200 again within 5 s, with no api restart (same `StartedAt`) | PASS | PASS |
| 5 | redis stopped: `/ready` 503 with `checks.engine` "down (engine: bullmq)"; back to 200 within 5 s | PASS | n/a |
| 5 | redis stopped with engine `db`: `/ready` unaffected (200) | n/a | PASS |
| 6 | `GET /nope` returns 404 `NOT_FOUND`; the body's id equals the header's | PASS | PASS |
| 6 | Malformed JSON returns 400 `VALIDATION_ERROR` | PASS | PASS |
| 6 | A 2 MB body returns 413 `PAYLOAD_TOO_LARGE` | PASS | PASS |
| 6 | The next request after these errors succeeds | PASS | PASS |
| 7 | `SCHEDULER_ENGINE=db docker compose up --build`: `/ready` and the worker's `app.ready` report `db`; no redis target in `app.starting` | — | PASS |
| 8 | `docker compose run … -e DATABASE_URL= -e SCHEDULER_ENGINE=kafka -e PORT=abc api` exits 78 within 5 s, naming all three variables, with no Prisma output | PASS | PASS |
| 9 | `docker compose stop api worker`: both log `app.shutdown_completed` with `forced:false` and exit with code 0 | PASS | PASS |
| 10 | After `down` / `up` without `-v`, `0000_baseline` is still in `_prisma_migrations` and the stack is healthy again | PASS | PASS |
| 11 | Infra only, `pnpm db:migrate`, then `pnpm db:seed` twice (exit 0 both times) | PASS | (engine-independent) |
| 11 | `pnpm dev`: api, worker and web up; editing `check-readiness.ts` restarts both api and worker (new `app.ready` within 4 s) | PASS | (engine-independent) |

¹ On the first clean run, one test failed: the e2e port-in-use case. It measured "exit within 5 s"
from spawn. On a cold checkout under full-suite load, booting Nest from TypeScript source took
longer than that, and the process was killed at 15 s. Run alone, it passed. The spec's edge case
is "exits with a clear error instead of hanging", so the test now measures from the listen attempt
(`app.starting`, logged right before `listen()`) to exit, still within 5 s. The kill budget is
60 s. T074 was amended accordingly, and the suite was re-run in the clean checkout: 224/224 passed.

² Verified by requesting the proxied `/ready` and by the `ReadinessIndicator` component tests.
The dashboard was not inspected visually in a browser.
