# Research: Project Foundation (001)

**Input**: [spec.md](./spec.md), constitution v1.0.0, `docs/architecture.md`, `docs/api-contract.md`

Each entry records a **Decision**, its **Rationale** and the **Alternatives considered**. The
constitution fixes the stack, so this file resolves how the fixed tools fit together. It does not
reopen which tools to use.

Versions: "current" means the latest stable major at implementation time, pinned exactly in
`pnpm-lock.yaml`. Where a major-version difference changes the approach, it is called out.

---

## R1. Workspace layout and module format

**Decision**:
- pnpm workspaces (`pnpm-workspace.yaml`: `packages/*`, `apps/*`). pnpm is pinned via the
  `packageManager` field and enabled with Corepack (Node 22 ships it).
- Package names: `@sta/domain`, `@sta/application`, `@sta/infrastructure`, `@sta/contracts`,
  `@sta/api`, `@sta/worker`, `@sta/web`.
- **All workspaces are ESM** (`"type": "module"`).
  - Backend packages and apps: TypeScript `module`/`moduleResolution` `NodeNext`, so relative
    imports carry the `.js` suffix (`./errors/domain-error.js`).
  - `apps/web`: Vite, `moduleResolution: Bundler`.
  - *Amended 2026-12-01 during implementation (user decision).* The original choice was
    CommonJS, but NestJS 12, the current major released 2026-08-27, is ESM-only, as are
    `@nestjs/swagger` 12, `zod` 4 and `uuid` 14.
- **Pinned versions** (found at implementation):
  - TypeScript **6.0.x**. TS 7 exists, but `typescript-eslint` supports `<6.1` and
    `@swc-node/register` supports `<7`.
  - Prisma **7.10.x**. Its npm `latest` tag points at an 8.0 release candidate.
  - NestJS **12.x**.
  - Root `engines.node` is `>=22`: containers pin Node 22 (constitution), and local
    development may use a newer LTS.
- Each library package's `exports` has a custom condition first:
  `{ ".": { "@sta/source": "./src/index.ts", "types": "./dist/index.d.ts", "default": "./dist/index.js" } }`.
  - TypeScript (`customConditions: ["@sta/source"]`), Vitest, Vite, dependency-cruiser and the
    dev runner (R2) resolve workspace packages to **source**.
  - Production Node resolves them to **compiled `dist`**.
- No TypeScript project references. `typecheck` runs `tsc --noEmit` per package, against source
  via the custom condition. `build` runs `tsc -p tsconfig.build.json` per package;
  `pnpm -r build` follows dependency (topological) order.
- The empty root `src/` folder, left over from repository initialisation, is removed.

**Rationale**:
- One module system everywhere matches the ESM-only NestJS 12 and its ecosystem natively,
  without relying on Node's `require(esm)` interop.
- The source condition removes the "build packages before you can typecheck or test" step,
  without making production run TypeScript.
- `contracts` is consumed from source by Vite and from `dist` by Node, without dual builds.

**Alternatives considered**:
- TypeScript project references with `tsc -b`: needs composite builds and emitted declarations
  before any typecheck. More moving parts for no gain at this size.
- CommonJS + NestJS 12 through `require(esm)`: the smallest plan change, but it mixes module
  systems and breaks on any dependency that uses top-level await.
- CommonJS + NestJS 11: starts a new project on a superseded major.
- Nest CLI "monorepo mode": it replaces pnpm workspaces with its own project model, and in
  recent majors it defaults to a bundler builder. It conflicts with per-layer packages.
- tsconfig `paths` aliases: they leak into runtime (need `tsconfig-paths`) and bypass package
  boundaries that dependency-cruiser must see.

## R2. Dev runner for `apps/api` and `apps/worker` (watch mode, FR-002)

**Decision**: `node --watch --import @swc-node/register/esm-register --conditions=@sta/source src/main.ts`.
- SWC transpiles TypeScript on the fly through ESM loader hooks, including
  `emitDecoratorMetadata`, which Nest DI needs. It also maps `.js` import suffixes to `.ts`
  sources.
- The custom condition loads workspace packages from source.
- `node --watch` restarts when any loaded module changes, including files in other packages.

`pnpm dev` runs api, worker and web in parallel (`pnpm -r --parallel --filter "./apps/*" dev`).

**Rationale**: one process per app and no build step in dev. Changes in `domain`,
`application`, `infrastructure` or `contracts` restart the dependent apps automatically.

**Fallback** (if module tracking proves unreliable on a platform): `tsc -w` per package plus
`nest start --watch -b swc` per app, with apps resolving packages via `dist`. This is
documented as a fallback only.

**Alternatives considered**:
- `tsx watch`: esbuild cannot emit decorator metadata, so Nest constructor injection breaks.
- `nest start --watch`: only watches the app's own `src`, so edits in packages are not picked up.
- ts-node: slow, and its ESM loader support is fragile.

## R3. Production build and container images

**Decision**:
- One multi-stage `Dockerfile` per app (`apps/api/Dockerfile`, `apps/worker/Dockerfile`,
  `apps/web/Dockerfile`), with the repository root as build context.
- Stages:
  1. `pnpm fetch` + `pnpm install --frozen-lockfile --offline`
  2. `pnpm --filter <app>... build`
  3. `pnpm deploy --legacy --filter <app> --prod /out`. The `--legacy` flag is used per
     command instead of a global `inject-workspace-packages=true`, which would make every
     workspace dependency a stale hard-linked copy and break source resolution in dev
     (amended during implementation)
  4. A `node:22-alpine` runtime stage running as the non-root `node` user
- Backend apps compile with `tsc`. Decorator metadata comes from `emitDecoratorMetadata`.
- `apps/web` is built with Vite and served by `nginx:alpine` on container port 80. Compose maps
  it to host port 5173.
- `.dockerignore` adds `**/node_modules`, `**/dist`, `.specify`, `specs`. The existing `*.md`
  exclusion is kept.

**Rationale**: small runtime images that contain only production dependencies and compiled
output. A single build context keeps workspace resolution intact.

**Alternatives considered**: running `vite preview` in the container (it is not a production
server); one shared image for api and worker (it couples their dependency sets and start
commands for little gain).

## R4. Architecture check (FR-005–FR-007, SC-002)

**Decision**: `pnpm lint:arch` runs two tools.

1. **dependency-cruiser** (`.dependency-cruiser.cjs`) checks import edges. Rules are listed in
   [contracts/architecture-rules.md](./contracts/architecture-rules.md).
   - `options.enhancedResolveOptions.conditionNames` includes `@sta/source`, so `@sta/*`
     imports resolve to real `packages/*/src` paths. `preserveSymlinks: false`.
   - `tsConfig` points at `tsconfig.base.json`. `doNotFollow: node_modules`.
   - `exclude: tooling/arch/fixtures`.
   - Every rule has `severity: error`.
2. **ESLint, architecture-only config** (`eslint.arch.config.mjs`), for rules that are not
   import edges, scoped to `packages/domain` and `packages/application`:
   - `no-restricted-globals`: `process`
   - `no-restricted-syntax`: `Date.now()` and `new Date()` with no arguments (reading the
     clock). `new Date(value)` is allowed because it converts a value and does not read the
     clock.
   - `no-restricted-properties`: `performance.now`

**Proof (SC-002)**: `tooling/arch/fixtures/<rule-name>/…` holds one minimal violating file tree
per rule. Each tree mirrors `packages/…`/`apps/…` paths, using relative imports and real npm
names. `tooling/arch/arch-rules.unit.test.ts` cruises each fixture with the dependency-cruiser
API (`cruise()`, using that fixture as base directory) and lints each ESLint fixture. It asserts:
- exactly the expected rule fires;
- the real repository has zero violations;
- every configured rule name has a fixture, so a rule without proof fails the test.

**Rationale**:
- dependency-cruiser is the constitution's chosen tool, but it cannot see `process.env` or
  `Date.now()`. Those are syntax, not imports.
- Fixture-driven tests make the rules themselves regression-tested.

**Alternatives considered**: `eslint-plugin-boundaries` alone (weaker cycle detection, not the
named tool); TypeScript project references as boundaries (they do not catch npm/core imports);
a manual review checklist (not automated).

## R5. Configuration validation (FR-012–FR-015, SC-006)

**Decision**:
- **Schemas**: zod schemas in `packages/infrastructure/src/config/`: a shared `baseSchema`,
  extended by `apiSchema` and `workerSchema`.
- **Engine rule**: a cross-field rule requires `REDIS_URL` when `SCHEDULER_ENGINE=bullmq`.
- **Loader**: `loadConfig(schema, env)` returns a frozen, typed `Readonly<Config>` or throws
  `ConfigError` listing every issue as `NAME: reason`.
- **No secret values in errors**: the reason text is built from issue codes only. Received
  values are never included for any key, secret or not.
- **Startup**: each app's `main.ts` calls the loader **before** creating the Nest
  application or context. On `ConfigError`, it writes one structured record
  (`event: "config.invalid"`, `issues: [...]`) to stderr, plus a human-readable block, and exits
  with code **78** (`EX_CONFIG`).
- **Delivery to code**: config reaches code only through DI (`APP_CONFIG` token).
  `process.env` is read only in standalone entry points: each app's `main.ts`, plus
  `apps/api/src/check-config.ts`, `apps/worker/src/healthcheck.ts`,
  `packages/infrastructure/prisma.config.ts`, `packages/infrastructure/prisma/seed.ts` and
  `apps/web/vite.config.ts` (FR-015). Each is a process entry point, not code called by other
  code. ESLint forbids `process` in `domain`/`application`; infrastructure receives values
  through constructor arguments.
- **Example file**: `.env.example` lists every variable from
  [contracts/configuration.md](./contracts/configuration.md). A unit test parses `.env.example`
  and asserts its keys are exactly the union of the schema keys, so docs and schema cannot drift.

**Rationale**:
- zod is already in the stack, and its `safeParse` returns all issues at once.
- A distinct exit code makes "bad config" observable in tests and in `docker compose ps`.

**Alternatives considered**: `@nestjs/config` with Joi (adds a library, validates inside Nest
after DI has started, and Joi is not in the stack); `envalid` (another library for what zod
already does).

**Scope**: only the variables this feature reads are defined. SMTP, file directories,
retry/timeout and engine-tuning variables from `docs/architecture.md` §8 are added by the
features that read them (Constitution VIII).

## R6. Logging and correlation context (FR-021–FR-027, SC-008)

**Decision**:
- **Ports** (in `application`, `src/ports/`):
  - `Logger`: `debug/info/warn/error(event, msg?, fields?)` plus `child(bindings)`.
  - `CorrelationContext`: `run(id, fn)` and `currentId(): string | undefined`.
- **Adapters** (in `infrastructure/src/observability/`):
  - `AlsCorrelationContext` (`node:async_hooks` `AsyncLocalStorage`).
  - `PinoLogger`. Pino is configured with:
    - `base: { service }` and ISO `timestamp`;
    - `messageKey: "msg"`, with the `event` field passed explicitly;
    - `formatters.level` to emit the level as a label;
    - a `mixin()` that adds `correlationId` from the ALS store to every record (FR-022: callers
      never pass it);
    - `redact` paths for `req.headers.authorization`, `req.headers.cookie`,
      `req.headers["x-api-key"]`, `*.password`, `*.databaseUrl`, `*.redisUrl` (FR-026).
  - `redactUrl()` masks credentials in connection strings before any startup summary is logged.
- **API request flow** (`apps/api`):
  - Nest's built-in body parser is **disabled** (`bodyParser: false`). `main.ts` registers, in
    order:
    1. the correlation middleware;
    2. `pino-http`;
    3. `express.json({ limit })`.
  - This guarantees the id is bound and echoed even when body parsing fails (400/413).
  - `pino-http` writes its record on response `finish`, so placing it before the body parser
    means parse failures still get exactly one completion record (FR-024).
  - The correlation middleware validates the incoming `X-Correlation-Id` with
    `^[A-Za-z0-9._-]{1,128}$`, or generates one with the `IdGenerator` (UUID v7). It sets the
    response header immediately, then calls `context.run(id, next)`.
  - `pino-http` writes exactly one `http.request_completed` record per request
    (`autoLogging`, `customSuccessMessage`/`customErrorMessage`, `customProps` with
    `event`, `method`, `path`, `statusCode`, `durationMs`). Its default `req`/`res`
    serializers are replaced by minimal ones, so headers appear only when redacted.
- **Worker**: the worker wraps startup, readiness probe and shutdown each in
  `context.run(newId, …)`, so the same mechanism is exercised now (FR-025). Feature 003 adds
  per-attempt ids.
- **Log level**: `LOG_LEVEL` (FR-027). Output goes to stdout. `pino-pretty` is a dev-only
  dependency, enabled with `LOG_PRETTY=true` in `pnpm dev`. It is never used in containers.

**Rationale**:
- AsyncLocalStorage plus a Pino `mixin` gives implicit propagation with no call-site plumbing.
- Keeping our own ports means `application` never sees Pino, and tests can assert log output
  with an in-memory logger.

**Alternatives considered**: `nestjs-pino` (convenient, but it owns its own ALS store, binds
logging to Nest, and the worker would still need a second mechanism); Nest's built-in
`ConsoleLogger` (not structured JSON); OpenTelemetry context (far beyond scope).

## R7. Error envelope and mapping (FR-028–FR-030, SC-003, SC-007)

**Decision**:
- **`packages/domain`**: `DomainError` (abstract; `code: string`, `message`, optional
  `details`, optional `cause`). It is the root of every business error from feature 002 on.
- **`packages/contracts`**:
  - `ErrorEnvelopeSchema` (zod) and the `ErrorCode` string union for HTTP codes:
    `VALIDATION_ERROR`, `NOT_FOUND`, `PAYLOAD_TOO_LARGE`, `SERVICE_UNAVAILABLE`,
    `INTERNAL_ERROR`. Later features extend the union.
  - `CORRELATION_ID_HEADER` and `CORRELATION_ID_PATTERN`, shared by `apps/api` and
    `apps/web`.
- **`apps/api`**: one global `AllExceptionsFilter`. It maps, in order:
  1. `DomainError` → status from `DOMAIN_ERROR_STATUS: Record<string, number>`; an unmapped
     code → 500 with a warning log;
  2. `ZodError` from the `ZodValidationPipe` → 400 `VALIDATION_ERROR`, with `details` from
     the issue paths;
  3. body-parser errors (`type: "entity.parse.failed"` → 400 `VALIDATION_ERROR`;
     `"entity.too.large"` → 413 `PAYLOAD_TOO_LARGE`);
  4. Nest `NotFoundException` (unmatched route, including unsupported method on an existing
     path) → 404 `NOT_FOUND`;
  5. `ServiceUnavailableError` (a local api error carrying failing checks) → 503
     `SERVICE_UNAVAILABLE`;
  6. any other `HttpException` → its status, with a matching generic code;
  7. anything else → 500 `INTERNAL_ERROR`, generic message, logged at `error` with stack and
     correlation id.
  The body always carries `correlationId` from the context, equal to the response header.
- **Process safety**:
  - `process.on("unhandledRejection" | "uncaughtException")` logs
    `process.unhandled_rejection`/`process.uncaught_exception` at `fatal`.
  - It then runs the graceful shutdown (R9) with the configured grace and exits with code 1.
  - Request-scoped errors never reach these handlers (the filter catches them), which satisfies
    SC-007.

**Rationale**: one filter is the single central mapping FR-029 asks for. Later features only add
entries to `DOMAIN_ERROR_STATUS`.

**Alternatives considered**: per-controller try/catch (duplicated and easy to forget); returning
`Result` types to controllers (adds ceremony without benefit for HTTP mapping).

**Clarification applied**: the 503 from `/ready` uses this envelope (spec Clarifications,
2026-12-01).

## R8. Health and readiness (FR-016–FR-020, SC-004, SC-005)

**Decision**:
- **Application layer**:
  - Port `HealthIndicator { name: string; check(signal: AbortSignal): Promise<void> }`. It
    rejects when the dependency is down.
  - Port `Clock { now(): Date; delay(ms, signal?): Promise<void> }`.
  - Use case `CheckReadiness` (plain class, `execute()`): runs all indicators **in parallel**.
    Each indicator races against `clock.delay(timeoutMs)`. On timeout it aborts the
    indicator's signal and marks it `down`. It returns
    `{ ready: boolean; checks: Record<name, "ok" | "down">; engine: name }`.
  - `FakeClock` and an in-memory `StubHealthIndicator` are exported from
    `@sta/application/testing`. They make timeouts deterministic (Constitution V).
- **Infrastructure indicators**:
  - `PrismaHealthIndicator`: `SELECT 1` via `$queryRaw`. The pg pool uses
    `connectionTimeoutMillis` = the check timeout.
  - `RedisHealthIndicator`: `PING` on an ioredis client with `lazyConnect`,
    `enableOfflineQueue: false`, `maxRetriesPerRequest: 1`. ioredis keeps reconnecting in the
    background, so recovery needs no restart (FR-018).
- **Engine check**, chosen in the composition root:
  - `SCHEDULER_ENGINE=bullmq` → `engine` check = Redis indicator.
  - `SCHEDULER_ENGINE=db` → `engine` check = database indicator, and no Redis client is created.
  - Feature 003 replaces this with `SchedulerPort.health()`.
- **API**:
  - `HealthController` (`apps/api`), outside the `/api` prefix.
  - `GET /health` → `{ status: "ok" }`, never touching dependencies.
  - `GET /ready` → 200 `{ status: "ready", checks: { database, engine: { name, status } } }`,
    or 503 envelope via `ServiceUnavailableError`.
  - Both set `Cache-Control: no-store`.
- **Startup**: the api does **not** require dependencies to boot. It starts and serves
  liveness; readiness turns green once dependencies answer. This covers the "dependency not yet
  up" edge case without crash loops.

**Rationale**:
- Readiness is an operation the system offers, so it is a use case. Timeout logic is then
  unit-testable with `FakeClock` instead of real timers.
- Checks are evaluated on demand, so a change shows on the next call (well inside SC-004's
  5 s).

**Alternatives considered**: `@nestjs/terminus` (adds a library; its timeout and response shape
fight the envelope requirement; puts readiness logic in the framework layer); caching check
results (stale answers; unnecessary at this scale).

## R9. Graceful shutdown (FR-031)

**Decision**:
- **API**: `SIGTERM`/`SIGINT` → `app.close()`. Nest calls `onApplicationShutdown`, which
  closes the HTTP server, Prisma and Redis.
  - Before that, the server stops accepting connections and calls `closeIdleConnections()`.
  - In-flight requests may finish until `SHUTDOWN_GRACE_MS`; after that,
    `closeAllConnections()` and exit.
  - Exit code 0 on a clean close, 1 if the grace expired with work pending.
  - Shutdown is idempotent: a second signal during shutdown is logged and ignored.
- **Worker**: same signals → stop the heartbeat → `app.close()` (closes clients) → exit 0
  within the grace period.
- **Logs**: `app.shutdown_started` and `app.shutdown_completed` (with `durationMs`).
- **Compose**: `stop_grace_period` = `SHUTDOWN_GRACE_MS` + 5 s, so the container is not killed
  before the app's own deadline.

**Alternatives considered**: relying on Nest `enableShutdownHooks()` alone (it has no forced
deadline, and keep-alive sockets can hold the process open).

## R10. Worker health signal (spec Assumption "Worker scope")

**Decision**:
- The worker writes the current epoch ms to `WORKER_HEARTBEAT_FILE` every 5 s while its
  Nest context is alive. It removes the file on shutdown.
- The compose healthcheck runs a short Node one-liner that fails if the file is missing or
  older than 20 s.
- No HTTP port is opened.

**Rationale**: it proves the event loop is alive without adding a server to a process that
must not serve HTTP. It reads only a local file.

**Alternatives considered**: a tiny HTTP health server (opens a port, which is extra surface);
`pgrep` (only proves the process exists, not that its loop runs).

## R11. Database tooling (FR-003)

**Decision**:
- Prisma, current major (v7 at time of writing), lives in `packages/infrastructure`.
- `prisma/schema.prisma` uses generator `prisma-client` with:
  - `output = "../src/persistence/prisma/generated"` (gitignored);
  - `moduleFormat = "esm"` (amended from `cjs` with R1's ESM decision).
- `prisma.config.ts` holds the schema path, migrations path and the datasource URL from
  `DATABASE_URL`.
- The runtime client uses the driver adapter `@prisma/adapter-pg` (`pg`), which v7 requires.
- **Baseline**: `migrations/0000_baseline/migration.sql`, created with
  `migrate dev --create-only`. It is an intentionally empty migration (comment only) that
  establishes migration history. No tables are added; feature 002 adds the first models.
- **Scripts** (root, delegating to the infrastructure package):
  - `db:generate` (also runs on `postinstall`);
  - `db:migrate` (`prisma migrate deploy`; `db:migrate:dev` for authoring);
  - `db:seed` (idempotent; a TypeScript seed entry that connects, reports
    "nothing to seed" and exits 0; feature 002 adds data).
- **Containers**: the api container's entrypoint runs, in order:
  1. `node dist/check-config.js` (the same loader as `main.ts`; exits 78 on invalid
     configuration, so FR-012 holds before Prisma ever sees `DATABASE_URL`);
  2. `prisma migrate deploy`;
  3. `exec node dist/main.js`.
  The worker never migrates. This keeps the stack at the six services FR-008 names.

**Rationale**:
- One migration runner, at a single, ordered point.
- The empty baseline proves the pipeline (FR-003) without inventing schema (Constitution VIII).

**Alternatives considered**: a one-shot `migrate` compose service (adds a seventh container
that the spec does not list); migrating from both api and worker (race).

**Note**: if the Prisma major at implementation differs from v7, follow its documented
generator and adapter setup. The constraint that Prisma stays inside `infrastructure` is
unchanged.

## R12. Docker Compose topology (FR-008–FR-011)

**Decision**:

| Service | Image | Host port | Healthcheck | Depends on |
|---|---|---|---|---|
| `postgres` | `postgres:17-alpine` | 5432 | `pg_isready` | — |
| `redis` | `redis:7-alpine` | 6379 | `redis-cli ping` | — |
| `mailpit` | `axllent/mailpit` (pinned tag) | 8025 (UI), 1025 (SMTP) | image's built-in `readyz` | — |
| `api` | built `apps/api` | 3000 | `GET /health` | postgres, redis (healthy) |
| `worker` | built `apps/worker` | — | heartbeat file (R10) | postgres, redis (healthy) |
| `web` | built `apps/web` (nginx) | 5173 → 80 | HTTP `GET /` | api (healthy) |

- **Volumes**: named volume `pgdata`, so data persists across restarts. Shared named volumes
  `files` → `/data/files` and `uploads` → `/data/uploads`, mounted in both api and worker
  (FR-009; read by feature 004).
- **Engine switch**: `SCHEDULER_ENGINE: ${SCHEDULER_ENGINE:-bullmq}` on api and worker. Changing
  one variable is the only change needed (FR-010). Redis keeps running under `db` so switching
  back needs no compose edit.
- **Mail**: Mailpit is the only SMTP host in the stack and there is no relay configuration, so
  real delivery is impossible (FR-011).
- **Container health** uses `/health` (liveness). Readiness is reported by `/ready` and checked
  by the quickstart. This avoids restart churn when a dependency blips.
- **Restarts**: `restart: unless-stopped` on api, worker and web.
- **Dev infra-only**: `docker compose up -d postgres redis mailpit`, then `pnpm dev` (R2).

**Alternatives considered**: `postgres:18` (its image changes the data volume layout; nothing
here needs 18); `redis:8` (no feature needed; 7 is ubiquitous).

## R13. Web dashboard shell (FR-032)

**Decision**:
- **Stack**: Vite + React + TypeScript, Tailwind CSS, shadcn/ui (only `card`, `badge`,
  `button` added now), TanStack Query, React Router (library mode; one route `/` plus a
  catch-all "not found" route).
- **Layout** follows `docs/architecture.md` §10:
  - `src/app/` for providers, router and layout;
  - `src/features/system-status/` for the readiness indicator: `components/` and `hooks/`,
    with `useReadiness` built on TanStack Query;
  - `src/services/` for `http-client.ts` and `health.service.ts`;
  - `src/shared/ui`.
- **HTTP client**:
  - Uses relative URLs. It adds `X-Correlation-Id` (`crypto.randomUUID()`).
  - It parses error envelopes with `ErrorEnvelopeSchema` from `@sta/contracts` into one
    `ApiError` class. A network failure becomes `ApiError` with `code: "NETWORK_ERROR"`
    (client-side only, never sent by the server).
  - A 503 from `/ready` is a *valid answer* for the indicator ("not ready"), not a crash.
- **Same-origin API access**: in dev, the Vite `server.proxy` forwards `/api`, `/health`,
  `/ready` and `/docs` to `http://localhost:3000`. In compose, the nginx config proxies the
  same paths to `api:3000`. The browser only ever talks to its own origin, so **no CORS
  configuration is needed**.
- **No polling** (Principle IX allows polling only for non-terminal runs):
  - readiness is fetched on mount, on window refocus (`refetchOnWindowFocus: true` for this
    query only) and when the user clicks a "Recheck" button;
  - `staleTime: 0`, `retry: false`;
  - no `refetchInterval`, no `useEffect` fetching.
  If feature 005 needs live status, that needs an explicit constitution amendment first
  (analysis C3, 2026-12-01).

**Rationale**: it is the minimum that proves the frontend structure (services layer, TanStack
Query, contracts sharing) works end to end.

**Deviation from `docs/architecture.md` §8**: `CORS_ORIGIN` is dropped, because same-origin
proxying makes it unnecessary (Constitution VIII). The doc is updated alongside this plan.

## R14. Test tooling and levels (FR-004, SC-009)

**Decision**:
- Vitest (current) with a root `vitest.config.ts` defining **projects by level**, selected by
  file suffix:

  | Project | Files | Notes |
  |---|---|---|
  | `unit` | `**/*.unit.test.ts` (packages, apps/api, apps/worker, tooling) | node env; `unplugin-swc` for Nest decorators |
  | `web` | `apps/web/**/*.test.ts(x)` | jsdom, Testing Library |
  | `contract` | `**/*.contract.test.ts` | port contract suites: `Clock` (`SystemClock` vs `FakeClock`), `HealthIndicator` (real vs stub), `Logger` (`PinoLogger` vs `InMemoryLogger`). Suites live in `@sta/application/testing`, import nothing from `vitest`, and receive `{ describe, it, expect }` from the calling test |
  | `integration` | `**/*.int.test.ts` | Testcontainers: Postgres 17, Redis 7 |
  | `e2e` | `apps/*/test/**/*.e2e.test.ts` | Supertest against an in-process Nest app built from the real module, with indicators overridden where a test needs "down"; plus spawned-process startup tests (exit 78) for api and worker |

- **Scripts**:
  - `test` = all projects;
  - `test:unit` = `unit` + `web`;
  - `test:contract`, `test:integration`, `test:e2e` one project each.
- The 500 path is proven by an e2e test that registers a test-only throwing controller into the
  testing module. Production code gets no debug route.
- **Compose smoke** (`docker compose up --build`, health, `/ready`) is a scripted manual check
  in [quickstart.md](./quickstart.md). Automating it is deferred to feature 006 (deliverables).

**Rationale**: level-based projects map directly to the CLAUDE.md commands. Suffixes make a
test's level visible from its name.

**Alternatives considered**: per-package Vitest configs (they duplicate setup and make
`test:unit` across packages awkward); Jest (not in the stack).

## R15. Lint and formatting

**Decision**:
- ESLint 9 flat config (`eslint.config.mjs`) with `typescript-eslint` (type-aware for backend
  packages), `eslint-plugin-react-hooks` for web, and `@typescript-eslint/no-explicit-any`
  as an error.
- `@ts-ignore` is banned in favour of `@ts-expect-error` with a description, via
  `@typescript-eslint/ban-ts-comment` with `minimumDescriptionLength`. This enforces the
  CLAUDE.md "comment explaining why" rule.
- Prettier for formatting (`pnpm format`, checked in `pnpm lint`).
- Shared `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `experimentalDecorators` + `emitDecoratorMetadata` (only
  apps/infrastructure need them; harmless elsewhere), `target ES2023`.

**Rationale**: it turns CLAUDE.md guardrails into machine checks.

## R16. API documentation (constitution: OpenAPI at `/docs`)

**Decision**:
- `@nestjs/swagger` serves `/docs` (UI) and `/docs-json`.
- Response schemas for `/health` and `/ready`, and the error envelope, come from the
  `@sta/contracts` zod schemas via zod's built-in JSON Schema export (`z.toJSONSchema`,
  zod v4). Hand-written DTO classes are not used, so contracts stay the single source.
- A unit test asserts the generated document contains `/health`, `/ready` and the
  `ErrorEnvelope` component (FR-020).

**Alternatives considered**: `nestjs-zod` (an extra dependency for what zod v4 provides natively);
DTO classes with decorators (duplicate the schemas).

## R17. Housekeeping found during planning

- `README.md` is currently **UTF-16 LE with CRLF**, and has uncommitted user edits. When the
  README is updated (FR-033), it is converted to UTF-8 (LF) so tools, diffs and GitHub render
  it reliably. The user's pending edits are preserved.
- `.gitignore` gains: `src/persistence/prisma/generated`, `*.tsbuildinfo`, `.env.*` except
  `.env.example`, and `.pnpm-store`.
- Work is currently on `main`. Per CLAUDE.md, create branch `001-foundation` before the first
  commit.

## R18. API collection (constitution Tech & Ops; analysis C4)

**Decision**: a Bruno collection in `api-collection/` at the repository root.
- Contents: `bruno.json`, `environments/local.bru`, and one `.bru` file per request, grouped
  in the folders `system/` and `errors/`.
- Each request carries a `tests` block asserting the status code and the `X-Correlation-Id`
  header.
- Every feature that adds or changes an endpoint updates it. Feature 006 completes it with the
  full success and error cases.

**Rationale**: Bruno stores plain-text `.bru` files in the repo. They diff and review like
code, need no account or cloud workspace, and the requirements allow Bruno or Postman. No
dependency is added; the Bruno app or `bru` CLI is used ad hoc.

**Alternatives considered**: a Postman collection (a single large JSON export that diffs
poorly, and usually lives in a cloud workspace); `.http` files (no assertions, and no
established runner for the submission).

## New dependencies (Constitution VIII)

| Package | Where | Reason |
|---|---|---|
| `@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`, `reflect-metadata`, `rxjs` | apps/api, apps/worker | Framework fixed by the constitution |
| `@nestjs/swagger` | apps/api | OpenAPI at `/docs` (constitution) |
| `express` (types + json parser) | apps/api | Manual body-parser ordering (R6) |
| `pino`, `pino-http` | infrastructure, apps/api | Structured logs (stack) |
| `pino-pretty` (dev) | root | Readable local logs only |
| `prisma`, `@prisma/client`, `@prisma/adapter-pg`, `pg` | infrastructure | Database (stack); adapter required by Prisma 7 |
| `ioredis` | infrastructure | Redis readiness; BullMQ's own client in 003 |
| `uuid` | infrastructure | UUID v7 ids (API convention) |
| `zod` | contracts, infrastructure | Schemas and config validation (stack) |
| `react`, `react-dom`, `react-router`, `@tanstack/react-query`, `tailwindcss`, shadcn/ui deps (`class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`) | apps/web | Frontend stack (constitution) |
| `vitest`, `unplugin-swc`, `@swc/core`, `@swc-node/register`, `supertest`, `testcontainers`, `@testcontainers/postgresql`, `@testcontainers/redis`, `@testing-library/react`, `jsdom` (dev) | root | Test stack (constitution) and dev runner (R2) |
| `dependency-cruiser`, `eslint`, `typescript-eslint`, `eslint-plugin-react-hooks`, `prettier`, `typescript` (dev) | root | Lint, architecture, types |
| `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite` (dev) | apps/web | Build tool and the React and Tailwind plugins (frontend stack) |
| `@testing-library/jest-dom`, `@testing-library/user-event` (dev) | apps/web | DOM matchers, and realistic clicks for the "Recheck" test |
| `@types/node`, `@types/pg`, `@types/express`, `@types/supertest`, `@types/react`, `@types/react-dom` (dev) | root, infrastructure, apps | Type definitions only |

**`domain` and `application` have zero runtime dependencies.** Their tests use the root
dev dependency `vitest` only.

## Implementation notes (amendments found while building)

- **R6, correlation after body parsing.** Body parsing completes in stream callbacks that run
  outside the request's AsyncLocalStorage context. A second middleware,
  `createCorrelationRebind`, re-enters the context right after `express.json`, using the id the
  first middleware set on the response. The final order is: correlation → request logging →
  `express.json` → correlation rebind → routes.
- **R7, no `setGlobalPrefix`.** Nest mounts its not-found handler under the global prefix, so
  with `setGlobalPrefix("api")` an unknown path such as `/nope` got Express's default HTML 404
  instead of the envelope (FR-028). Business controllers therefore use `API_PREFIX` in their own
  `@Controller` path. `/health`, `/ready` and `/docs` stay at the root.
- **R11, migrating from the package directory.** `docker-entrypoint.sh` runs
  `prisma migrate deploy` from inside `node_modules/@sta/infrastructure`, using that package's
  own Prisma CLI, instead of passing `--config` from `/app`. `prisma.config.ts` uses paths
  relative to the package (`prisma/schema.prisma`, `prisma/migrations`), so it is simplest to
  run it from the package directory. Verified on 2026-12-03 with `docker compose up --build`:
  the baseline migration applies, and a restart is a no-op.
- **R4, dependency-cruiser details.** Each was found while building, and each is guarded by the
  fixture tests:
  - **Exclusions are anchored.** `exclude` is `^tooling/arch/fixtures/|^(packages|apps)/[^/]+/dist/`.
    The planned unanchored `/dist/` also matched *resolved* npm targets such as
    `…/vitest/dist/index.js`, so those edges were dropped and a violation like domain importing
    `@nestjs/common` went unreported. Generated Prisma code is `doNotFollow` instead of excluded,
    so edges into it are still checked.
  - **Arch-only tsconfig.** `tsConfig` is `tooling/arch/tsconfig.arch.json`, which is
    `tsconfig.base.json` plus the web app's `@/*` path. Without it, every web-internal import was
    unresolved, so cycles in the web app went unchecked. `enhancedResolveOptions.alias` is
    rejected by dependency-cruiser's config schema.
  - **Type-only imports count** (`tsPreCompilationDeps: true`).
  - **Test-file exception.** The test-file exception (`vitest`) is a second entry with the same
    rule name, so one rule still has one fixture.
  - **Bare `@sta/*` names.** For layers without a no-external rule (infrastructure, the apps),
    unresolved bare `@sta/<forbidden>` names are matched too.
  - **Safe regexes.** Regexes avoid nested quantifiers, which dependency-cruiser rejects as unsafe.
- **US4, validate before loading the app.**
  - **Lazy app loading.** `main.ts` (api and worker) validates the configuration through
    `@sta/infrastructure/config`, then dynamically imports the app. For the api that is
    `start-api.ts`; for the worker it is `bootstrap.ts`.
  - **`@sta/infrastructure/config`** is a lightweight subpath export of the infrastructure
    package (zod + Node built-ins).
  - **Why:** with static imports, a bad configuration first loaded Nest, Prisma, ioredis and
    pino. The api then took 5.5–15 s to exit 78 under full-suite load, against SC-006's 5 s.
  - **Error output.** The config error is written with `fs.writeSync(2, …)`, because stderr
    pipes are asynchronous on Windows and `process.exit(78)` could truncate them.
- **R5/R6, request logging details.**
  - **One record, built at finish.** The `http.request_completed` record is built once, when the
    response finishes, with pino-http's `customSuccessObject` / `customErrorObject`. `customProps`
    is not used: pino-http evaluates it at request start too and adds the result as child
    bindings, which duplicates `statusCode`/`durationMs` keys with stale values.
  - **No extra bindings.** `quietResLogger: true` with `quietReqLogger: false`, so neither `req`,
    `res` nor `reqId` bindings are added.
  - **`correlationId` from the response header.** The record takes `correlationId` from the
    response header, because a response can finish outside the request's async context. A
    body-parser error is raised from a socket callback, for example.
- **R7, body-parser errors arrive wrapped.**
  - **Unwrapping.** Nest's Express adapter wraps body-parser errors in an `HttpException`, with
    the parser's raw message (which can quote the body). It keeps the original as `cause`, so the
    filter looks through `cause` for the `type`.
  - **Other body-parser types.** Other body-parser error types keep their 4xx status, as
    `VALIDATION_ERROR`.
  - **ZodError root path.** A root-level `ZodError` issue (e.g. unknown keys) has
    `details[].path` `""`.
- **R2, `node --watch` is sufficient (no fallback needed).** Verified on 2026-12-03 (quickstart
  §11, Windows 11): editing `packages/application/src/use-cases/check-readiness.ts` restarts both
  api and worker, which log `app.ready` again within about 25 s. On Windows, `fs.watch` sends
  duplicate events, so there are several extra restarts while the apps first start. They stop
  once the apps settle, with no restarts while idle, and do not affect behaviour.
