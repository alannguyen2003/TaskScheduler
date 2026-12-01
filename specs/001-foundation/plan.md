# Implementation Plan: Project Foundation

**Branch**: `001-foundation` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-foundation/spec.md`

## Summary

Deliver a working, empty skeleton of the Schedule Task Application with no scheduling
behaviour. It consists of:

- a pnpm workspace with the four layer packages and three apps;
- an architecture check (dependency-cruiser + a scoped ESLint config) proven by per-rule
  fixtures;
- a six-service Docker Compose stack;
- zod-validated configuration that fails fast with exit code 78;
- Pino JSON logs with AsyncLocalStorage-based correlation ids;
- one global exception filter producing the error envelope;
- `GET /health` and `GET /ready`. Readiness is a plain application use case
  (`CheckReadiness`), timed with an injected `Clock`.

The web app is a shell with a readiness indicator, talking to the API same-origin through a
proxy.

The design decisions are in [research.md](./research.md) (R1–R17).

## Technical Context

**Language/Version**: TypeScript 6.0 (strict) on Node.js 22 LTS (containers); ESM in every
workspace. Amended during implementation, because NestJS 12 is ESM-only (research R1).

**Primary Dependencies**: NestJS 12 (Express platform), Prisma 7 with `@prisma/adapter-pg`,
ioredis, Pino and pino-http, zod v4, `@nestjs/swagger`; Vite, React, React Router,
TanStack Query, Tailwind CSS, shadcn/ui. The full list with reasons is in
[research.md § New dependencies](./research.md#new-dependencies-constitution-viii).

**Storage**: PostgreSQL 17, with an empty baseline migration and no tables in this feature.
Redis 7 is used only as a readiness target when `SCHEDULER_ENGINE=bullmq`.

**Testing**: Vitest projects `unit`, `web`, `contract`, `integration`, `e2e`
(Testcontainers for Postgres/Redis, Supertest for e2e, Testing Library and jsdom for web),
plus fixture-based architecture-rule tests.

**Target Platform**: Linux containers (`node:22-alpine`, `nginx:alpine`) via Docker Compose.
Development hosts are Windows, macOS or Linux.

**Project Type**: web application. It is a monorepo with an API service, a background
worker, an SPA, and shared layer packages.

**Performance Goals**:
- `/health` answers in under 1 s at all times (SC-005);
- `/ready` answers within the check timeout plus overhead (≤ 2.5 s by default);
- the stack is healthy within 2 minutes after the images are built (US1-AS1).

**Constraints**:
- no dependencies may be required for the api to boot;
- each readiness check is bounded at 2 s by default;
- graceful shutdown completes within 10 s by default;
- JSON bodies are limited to 1 MB;
- no CORS: the web app reaches the API same-origin via a proxy.

**Scale/Scope**: a single-node development and demo deployment, with 6 containers and
7 workspaces. Two HTTP endpoints are added, plus the cross-cutting conventions every later
endpoint inherits.

No NEEDS CLARIFICATION items remain. The one spec ambiguity (the 503 body shape) was
clarified on 2026-12-01, and every technical unknown is resolved in research.md.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | How this plan complies | Pre | Post |
|---|---|---|---|---|
| I | Clean Architecture | Packages `domain` → `application` → `infrastructure`; `contracts` is a zod-only leaf; apps are the composition roots. Enforced by `lint:arch` with 11 import rules and 2 syntax rules, each proven by a fixture ([contracts/architecture-rules.md](./contracts/architecture-rules.md)). Prisma stays in `infrastructure`. | ✅ | ✅ |
| II | Ports and Adapters | `Clock`, `IdGenerator`, `Logger`, `CorrelationContext` and `HealthIndicator` are ports in `application`, with adapters in `infrastructure`. `CheckReadiness` is a plain class with `execute()` and no decorators, wired by `useFactory`. `DomainError` lives in domain, and only `apps/api` maps it to HTTP. The controller only presents. | ✅ | ✅ |
| III | PostgreSQL Is the Source of Truth | No state yet. The migration pipeline is established (empty baseline). Nothing is held outside the database. | ✅ (n/a) | ✅ (n/a) |
| IV | Interchangeable Engines | `SCHEDULER_ENGINE` is validated and selects the readiness target. No engine-native policy is introduced. Engines and their contract suite arrive in 003, so the requirement "both engines pass the contract suite" is vacuous here. | ✅ (n/a) | ✅ (n/a) |
| V | Test-First Where It Matters | `DomainError`, `FakeClock`, `CheckReadiness` (timeouts via `FakeClock`), config loader, correlation context, exception filter and web `ApiError` all get unit tests. Contract suites cover every port with more than one implementation: `Clock`, `HealthIndicator` and `Logger`. The suites import nothing from `vitest`. Integration tests use real Postgres and Redis. e2e covers health, ready, the envelope and correlation. Tests are written before the code they cover. | ✅ | ✅ |
| VI | Observability and Error Discipline | Correlation id on every request (bound before body parsing). Pino JSON with mixin-injected id. One `http.request_completed` per request. One envelope from one filter. Process-level handlers. Request errors never crash the process. Attempt timing fields are n/a until 003. | ✅ | ✅ |
| VII | Safety | Config is validated before anything starts (exit 78, values never echoed). `.env` is gitignored, and `.env.example` is test-enforced to match the schema. Mailpit is the only SMTP host. Header and URL redaction. Non-root containers. File sandbox and payload validation are n/a (004/002). | ✅ | ✅ |
| VIII | Simplicity | Only the variables actually read are defined. No tables. No terminus or nestjs-pino. Same-origin proxy instead of CORS config. No project references. Every new dependency has a stated reason (research.md). `domain`/`application` have **zero** runtime dependencies. `any`/`@ts-ignore` are lint-banned without a reason. | ✅ | ✅ |
| IX | Frontend Discipline | Feature folder `features/system-status`. One `http-client` plus `health.service`. TanStack Query with a key factory. Envelope parsed with the `@sta/contracts` schema. No `useEffect` fetching. **No polling**: readiness is fetched on mount, on refocus and on "Recheck". UTC handling is n/a (no times shown). | ✅ | ✅ |
| — | Tech & Ops constraints | Stack as fixed. Compose with six services, healthy with either engine. `/ready` checks the database and the engine's backing store, 503 otherwise. Migrations are append-only. OpenAPI at `/docs`. The Bruno API collection is updated with the new endpoints (R18). | ✅ | ✅ |
| — | Workflow gates | Layer stated for every unit (Project Structure below). Tasks via `/speckit-tasks`; `/speckit-analyze` before implementing. | ✅ | ✅ |

**Result**: PASS (pre-research) and PASS (post-design). No violations need justification in
Complexity Tracking. The first post-design pass was corrected after `/speckit-analyze`
(2026-12-01). That analysis found five constitution conflicts:
- C1: missing `Logger` contract suite;
- C2: contract suites importing `vitest`;
- C3: readiness polling;
- C4: no API collection;
- C5: incomplete dependency table.
All five were resolved in tasks.md and research.md, and the table above reflects the
corrected design.

### Notes

- **Reference-doc deviations** (CLAUDE.md: say why):
  1. `NOT_FOUND` is added to the error codes (spec).
  2. The `/ready` 503 body is an envelope (spec clarification).
  3. `CORS_ORIGIN` is dropped in favour of a same-origin proxy (R13).
  4. Configuration variables are introduced by the feature that reads them (R5).

  `docs/api-contract.md` and `docs/architecture.md` §8 are updated alongside this plan.

## Project Structure

### Documentation (this feature)

```text
specs/001-foundation/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R17
├── data-model.md        # Phase 1: runtime entities (no DB tables)
├── quickstart.md        # Phase 1: runnable validation guide
├── contracts/
│   ├── http-api.openapi.yaml     # /health, /ready, error envelope, conventions
│   ├── configuration.md          # env variables, validation, exit codes
│   ├── logging.md                # log record schema, event catalogue, redaction
│   ├── architecture-rules.md     # lint:arch rule names and scopes
│   └── developer-commands.md     # root scripts and compose entry points
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks; not created here)
```

### Source Code (repository root)

Each entry is annotated with its **package/layer** (Constitution workflow gate).

```text
package.json                    # root scripts (contracts/developer-commands.md); packageManager pnpm
pnpm-workspace.yaml             # packages/*, apps/*
tsconfig.base.json              # strict; customConditions ["@sta/source"]
eslint.config.mjs               # general lint
eslint.arch.config.mjs          # architecture syntax rules (domain, application)
.dependency-cruiser.cjs         # architecture import rules
vitest.config.ts                # projects: unit, web, contract, integration, e2e
.env.example                    # exactly the keys in contracts/configuration.md
docker-compose.yml              # six services (research R12)
.dockerignore / .gitignore      # updated (R3, R17)

packages/
  domain/                       # LAYER: domain (pure TS, zero deps)
    src/errors/domain-error.ts
    src/index.ts
    src/errors/domain-error.unit.test.ts
  application/                  # LAYER: application (depends on domain only)
    src/ports/clock.ts                 # Clock + CLOCK token
    src/ports/id-generator.ts          # IdGenerator + token
    src/ports/logger.ts                # Logger + token
    src/ports/correlation-context.ts   # CorrelationContext + token
    src/ports/health-indicator.ts      # HealthIndicator + tokens
    src/use-cases/check-readiness.ts   # CheckReadiness (plain class, execute())
    src/testing/fake-clock.ts          # exported as @sta/application/testing
    src/testing/stub-health-indicator.ts
    src/testing/in-memory-logger.ts
    src/testing/test-api.ts            # TestApi = { describe, it, expect } (suites import no vitest)
    src/testing/clock.contract.ts      # reusable Clock contract suite
    src/testing/health-indicator.contract.ts
    src/testing/logger.contract.ts     # Logger: PinoLogger vs InMemoryLogger
    src/index.ts
    src/**/*.unit.test.ts, *.contract.test.ts
  infrastructure/               # LAYER: infrastructure (adapters; may use libraries)
    prisma/schema.prisma               # generator prisma-client, moduleFormat esm
    prisma/migrations/0000_baseline/migration.sql   # empty baseline
    prisma/seed.ts                     # idempotent, no data
    prisma.config.ts
    src/config/schema.ts               # baseSchema, apiSchema, workerSchema
    src/config/load-config.ts          # loadConfig → frozen config | ConfigError
    src/config/redact-url.ts
    src/observability/pino-logger.ts
    src/observability/als-correlation-context.ts
    src/time/system-clock.ts
    src/ids/uuid-v7-id-generator.ts
    src/persistence/prisma/prisma-client.factory.ts   # PrismaClient + PrismaPg adapter
    src/persistence/prisma/generated/                 # gitignored
    src/health/prisma-health-indicator.ts
    src/health/redis-health-indicator.ts
    src/redis/redis-client.factory.ts
    src/config/format-config-error.ts  # config.invalid record + human block (shared by both apps)
    src/lifecycle/graceful-shutdown.ts # signal handling, grace deadline, idempotent (shared by both apps)
    src/lifecycle/process-handlers.ts  # unhandledRejection / uncaughtException → fatal log → shutdown → exit 1
    src/index.ts
    src/**/*.unit.test.ts, *.contract.test.ts, *.int.test.ts
  contracts/                    # LEAF: HTTP schemas (zod only), shared with web
    src/errors.ts                      # ErrorCode, ErrorEnvelopeSchema
    src/health.ts                      # LivenessResponseSchema, ReadinessResponseSchema
    src/correlation.ts                 # CORRELATION_ID_HEADER, CORRELATION_ID_PATTERN
    src/index.ts
    src/*.unit.test.ts

apps/
  api/                          # COMPOSITION ROOT (NestJS HTTP)
    Dockerfile, docker-entrypoint.sh   # check-config → migrate deploy → main
    src/main.ts                        # load config → create app → middleware order → listen
    src/check-config.ts                # used by the entrypoint (exit 78)
    src/app.module.ts
    src/composition/config.module.ts         # APP_CONFIG
    src/composition/observability.module.ts  # LOGGER, CORRELATION_CONTEXT, ID_GENERATOR, CLOCK
    src/composition/health.module.ts         # indicators by engine, CheckReadiness via useFactory
    src/http/configure-http-app.ts           # shared by main.ts and e2e: middleware order, filter, prefix, OpenAPI
    src/http/correlation.middleware.ts
    src/http/request-logging.ts              # pino-http config
    src/http/all-exceptions.filter.ts
    src/http/domain-error-status.ts          # DOMAIN_ERROR_STATUS map (empty in 001)
    src/http/service-unavailable.error.ts
    src/http/zod-validation.pipe.ts
    src/http/openapi.ts                      # Swagger setup from contracts schemas
    src/health/health.controller.ts          # GET /health, GET /ready
    src/lifecycle/install-api-shutdown.ts    # signal wiring + server draining; shared by main.ts and the shutdown e2e
    src/**/*.unit.test.ts
    test/*.e2e.test.ts                       # health, ready (up/down), envelope, correlation, config exit 78, 500 via test-only controller
  worker/                       # COMPOSITION ROOT (Nest application context, no HTTP)
    Dockerfile
    src/main.ts                        # load config (exit 78) → bootstrap
    src/bootstrap.ts                   # createApplicationContext → startup probe → heartbeat; lifecycle logs (testable)
    src/worker.module.ts
    src/composition/*.module.ts        # shares the factories pattern with api
    src/lifecycle/heartbeat.ts         # WORKER_HEARTBEAT_FILE writer
    src/healthcheck.ts                 # compose healthcheck script (file age ≤ 20 s)
    src/**/*.unit.test.ts
    test/config.e2e.test.ts            # spawned process exits 78 on bad config
  web/                          # FRONTEND (imports @sta/contracts only)
    Dockerfile, nginx.conf             # static + proxy /api,/health,/ready,/docs → api:3000
    vite.config.ts                     # dev proxy → localhost:3000; resolve.conditions @sta/source
    src/app/{providers.tsx,router.tsx,layout.tsx}
    src/features/system-status/{components/ReadinessIndicator.tsx,hooks/use-readiness.ts}
    src/services/{http-client.ts,api-error.ts,health.service.ts,query-keys.ts}
    src/shared/ui/                     # shadcn: card, badge, button
    src/**/*.test.ts(x)

api-collection/                 # Bruno collection (R18): bruno.json, environments/local.bru, system/*.bru, errors/*.bru

tooling/
  arch/
    fixtures/<rule-name>/...           # one violating tree per rule (excluded from real runs)
    arch-rules.unit.test.ts            # each fixture trips exactly its rule; repo is clean; every rule has a fixture
```

**Structure Decision**: this is the monorepo layout from `docs/architecture.md` §1 (*Repository
layout*), unchanged, plus `tooling/arch` for the architecture-rule proofs. The empty root
`src/` directory left by repository initialisation is removed. Package names use the
`@sta/*` scope.

## Phase outputs

- **Phase 0**: [research.md](./research.md). All unknowns resolved (R1–R17), with the
  dependency table.
- **Phase 1**:
  - [data-model.md](./data-model.md)
  - [contracts/](./contracts/) (OpenAPI subset, configuration, logging, architecture rules,
    developer commands)
  - [quickstart.md](./quickstart.md)
- **Agent context**: no Spec Kit agent-context script is installed in this project. CLAUDE.md's
  "Commands" section already matches [contracts/developer-commands.md](./contracts/developer-commands.md)
  for the commands it lists, so no change is needed.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations. This section is intentionally empty.
