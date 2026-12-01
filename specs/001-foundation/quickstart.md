# Quickstart: validating feature 001 (Project Foundation)

This is a runnable checklist that proves the foundation works end to end. Each step names the
spec items it validates. Shapes and names are defined in [contracts/](./contracts/) and
[data-model.md](./data-model.md) and are not repeated here.

The commands use a POSIX shell (Git Bash works on Windows). `curl -i` shows headers.

## Prerequisites

- Docker with Compose v2
- Node.js 22 LTS, with Corepack enabled (`corepack enable`), which provides the pinned pnpm
- Free ports: 3000, 5173, 5432, 6379, 8025, 1025

## 1. Quality gate on a clean checkout (FR-002, FR-004, FR-007, SC-009)

```bash
cp .env.example .env
pnpm install
pnpm lint && pnpm lint:arch && pnpm typecheck
pnpm test:unit && pnpm test:contract
pnpm test:integration && pnpm test:e2e      # needs Docker
```

**Expected**: every command exits 0. The test output lists at least one passing test in each of
`domain`, `application`, `infrastructure`, `contracts`, `api`, `worker`, `web` and
`tooling/arch`.

## 2. Architecture check catches violations (US3, SC-002)

The automated proof is `tooling/arch/arch-rules.unit.test.ts`, already run in step 1. For a
manual check:

```bash
echo "import 'node:fs';" >> packages/domain/src/index.ts
pnpm lint:arch            # expect: FAIL, rule domain-no-external, file packages/domain/src/index.ts
git checkout packages/domain/src/index.ts
pnpm lint:arch            # expect: pass
```

## 3. Full stack with one command (US1, FR-008, FR-009, SC-001)

```bash
docker compose up --build -d
docker compose ps         # expect: postgres, redis, mailpit, api, worker, web — all "healthy"
```

**Expected**:
- `http://localhost:5173` shows the dashboard shell with a green "API ready" indicator.
- `http://localhost:3000/docs` shows `/health` and `/ready` (FR-020).
- `http://localhost:8025` shows the Mailpit inbox (FR-011).

## 4. Liveness, readiness and correlation (US2, US5, FR-016–FR-021)

```bash
curl -i http://localhost:3000/health
# 200 {"status":"ok"}, header X-Correlation-Id: <generated uuid>

curl -i -H 'X-Correlation-Id: demo-123' http://localhost:3000/ready
# 200 {"status":"ready","checks":{"database":"ok","engine":{"name":"bullmq","status":"ok"}}}
# header X-Correlation-Id: demo-123

curl -i -H $'X-Correlation-Id: bad\tvalue' http://localhost:3000/health
# header X-Correlation-Id is a newly generated id, not "bad\tvalue"

docker compose logs api | grep demo-123
# exactly one http.request_completed record with correlationId "demo-123"
```

## 5. Readiness reacts to dependency loss and recovery (US2-AS3/AS5, FR-018, SC-004, SC-005)

```bash
docker compose stop postgres
curl -i http://localhost:3000/ready      # 503, envelope SERVICE_UNAVAILABLE, details checks.database "down"
curl -i http://localhost:3000/health     # still 200, answers in < 1 s
docker compose start postgres            # wait until postgres is healthy
curl -i http://localhost:3000/ready      # 200 again; api was not restarted (docker compose ps: same uptime)
```

Repeat with `redis` while the engine is `bullmq`: expect `checks.engine` with message
`down (engine: bullmq)`.

## 6. Error envelope (US6, FR-028–FR-030, SC-003)

```bash
curl -i http://localhost:3000/nope
# 404 {"error":{"code":"NOT_FOUND",...,"correlationId":"<same as header>"}}

curl -i -X POST -H 'Content-Type: application/json' --data '{bad' http://localhost:3000/nope
# 400 VALIDATION_ERROR (the body is rejected before routing)

head -c 2000000 /dev/zero | tr '\0' 'a' | sed 's/^/"/;s/$/"/' > /tmp/big.json
curl -i -X POST -H 'Content-Type: application/json' --data-binary @/tmp/big.json http://localhost:3000/nope
# 413 PAYLOAD_TOO_LARGE
```

The 500 `INTERNAL_ERROR` path is validated by the e2e suite (step 1), using a test-only route.

## 7. Engine switch with one setting (US1-AS3, FR-010)

```bash
docker compose down
SCHEDULER_ENGINE=db docker compose up --build -d
curl -s http://localhost:3000/ready      # engine.name == "db"
docker compose logs worker | grep app.ready   # engine "db"
```

## 8. Bad configuration fails fast (US4, FR-012–FR-014, SC-006)

```bash
docker compose run --rm -e DATABASE_URL= -e SCHEDULER_ENGINE=kafka -e PORT=abc api
# exit code 78 within 5 s; output lists DATABASE_URL, SCHEDULER_ENGINE and PORT;
# no connection-string value appears
echo $?
```

## 9. Graceful shutdown (FR-031)

```bash
docker compose stop api worker
docker compose logs api worker | grep app.shutdown_completed   # both present, forced:false
docker compose ps -a api worker                                # exit code 0
```

## 10. Persistence (US1-AS5, FR-009)

```bash
docker compose down              # without -v
docker compose up -d
docker compose exec postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c 'select count(*) from _prisma_migrations'
# baseline migration is still recorded (count >= 1)
```

## 11. Dev mode with watch (US1-AS2)

```bash
docker compose up -d postgres redis mailpit
pnpm db:migrate && pnpm db:seed && pnpm db:seed   # seed is idempotent
pnpm dev
# edit packages/application/src/use-cases/check-readiness.ts (e.g. a log message):
# the api and worker restart automatically; web hot-reloads at http://localhost:5173
```

## Clean-up

```bash
docker compose down -v
```
