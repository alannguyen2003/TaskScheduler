---

description: "Task list for feature 001 — Project Foundation"
---

# Tasks: Project Foundation

**Input**: Design documents from `specs/001-foundation/`

**Prerequisites**:
- [plan.md](./plan.md)
- [spec.md](./spec.md)
- [research.md](./research.md) (decisions R1–R17)
- [data-model.md](./data-model.md)
- [contracts/](./contracts/)
- [quickstart.md](./quickstart.md)

**Tests**: REQUIRED. FR-004, SC-002 and SC-009 require them, as do Constitution Principle V
(test-first) and CLAUDE.md's Definition of Done. Within each phase, test tasks come **before**
the implementation they cover. Write a test, run it, and see it fail for the right reason
before implementing.

**Organization**: tasks are grouped by user story. Both P1 stories are in Phases 3–4:
- **US2** (health/readiness) comes before **US1** (one-command stack), because the stack's
  container health checks and the dashboard indicator consume US2's endpoints.
- P2 stories (US3, US4) follow, then P3 stories (US5, US6).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: the user story the task belongs to (US1–US6 from spec.md)
- Paths are repository-relative. Layer ownership follows [plan.md § Project Structure](./plan.md#project-structure).

## Path Conventions (monorepo, see plan.md)

- Layer packages: `packages/{domain,application,infrastructure,contracts}/src/`
- Apps: `apps/{api,worker,web}/`
- Architecture proofs: `tooling/arch/`
- Test file suffix selects the Vitest project (research R14):
  - `*.unit.test.ts` → `unit`
  - `*.contract.test.ts` → `contract`
  - `*.int.test.ts` → `integration`
  - `apps/*/test/**/*.e2e.test.ts` → `e2e`
  - `apps/web/**/*.test.ts(x)` → `web`

## Global rules for every task

- **Allowed imports**: never import across layers against
  [contracts/architecture-rules.md](./contracts/architecture-rules.md). `domain` and
  `application` get **no** runtime dependencies.
- **`process.env`**: read only in standalone entry points: `apps/*/src/main.ts`,
  `apps/api/src/check-config.ts`, `apps/worker/src/healthcheck.ts`,
  `packages/infrastructure/prisma.config.ts`, `packages/infrastructure/prisma/seed.ts` and
  `apps/web/vite.config.ts` (FR-015).
- **Contract suites** from `@sta/application/testing` import nothing from `vitest`. The
  calling test file passes `{ describe, it, expect }` as the first argument.
- **Reusable fakes**: adding a reusable fake for a port to `src/testing/` gives that port a
  second implementation, so it also needs a contract suite (Constitution V). One-off stubs
  stay inline in the test file that uses them.
- **`any` / `@ts-ignore`**: no `any`; no `@ts-ignore`. A `@ts-expect-error` must carry a
  reason (CLAUDE.md).
- **Commits**: one Conventional Commit per task (or tight group), on branch
  `001-foundation`, never on `main`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: an installable, lintable, type-checkable empty workspace (research R1, R3, R14, R15,
R17).

- [X] T001 Create branch `001-foundation` from `main`, keeping the user's uncommitted `README.md` edits in the working tree (`git switch -c 001-foundation`). Delete the empty root `src/` directory. Create these empty directories: `packages/domain/src`, `packages/application/src`, `packages/infrastructure/src`, `packages/contracts/src`, `apps/api/src`, `apps/api/test`, `apps/worker/src`, `apps/worker/test`, `apps/web/src`, `tooling/arch/fixtures`
- [X] T002 Create the root workspace files `package.json`, `pnpm-workspace.yaml`, `.npmrc` and `.nvmrc`:
  - **`package.json`**:
    - `"private": true`, `"name": "schedule-task-app"`;
    - `packageManager`: the installed pnpm 11.x (research R1);
    - `"engines": { "node": ">=22" }` (containers pin Node 22; research R1);
    - every script named in [contracts/developer-commands.md](./contracts/developer-commands.md), implemented with:
      - `pnpm -r` for `build` and `typecheck`;
      - `pnpm -r --parallel --filter "./apps/*" dev` for `dev`;
      - `vitest run` with `--project` flags for the test scripts;
      - `pnpm --filter @sta/infrastructure <script>` for the `db:*` scripts;
    - root devDependencies from the research.md dependency table: `typescript`, `@types/node@22`, `vitest`, `unplugin-swc`, `@swc/core`, `@swc-node/register`, `eslint`, `typescript-eslint`, `eslint-plugin-react-hooks`, `prettier`, `dependency-cruiser`, `pino-pretty`, `supertest`, `@types/supertest`, `testcontainers`, `@testcontainers/postgresql`, `@testcontainers/redis`.
  - **`pnpm-workspace.yaml`**: `packages/*` and `apps/*`.
  - **No `.npmrc`**: `pnpm deploy --legacy` is used in the Dockerfiles instead of `inject-workspace-packages` (research R3).
  - **`.nvmrc`**: `22`.
- [X] T003 Create `tsconfig.base.json` per research R15:
  - `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`;
  - `experimentalDecorators`, `emitDecoratorMetadata`;
  - `target ES2023`, `module`/`moduleResolution` `NodeNext`;
  - `customConditions: ["@sta/source"]`;
  - `declaration`, `sourceMap`, `skipLibCheck`.
- [X] T004 [P] Create `packages/domain/package.json`, `tsconfig.json` and `tsconfig.build.json`, plus `src/index.ts` (`export {}`):
  - **`package.json`**: `@sta/domain`, `"type": "module"`, `exports["."]` = `{ "@sta/source": "./src/index.ts", "types": "./dist/index.d.ts", "default": "./dist/index.js" }`, **no dependencies**, scripts `build` (`tsc -p tsconfig.build.json`) and `typecheck` (`tsc --noEmit`), `files: ["dist"]`.
  - **`tsconfig.json`**: extends the base, includes `src`.
  - **`tsconfig.build.json`**: `outDir dist`, excludes `**/*.test.ts`.
- [X] T005 [P] Create the `packages/application` package files the same way as T004, as `@sta/application`, with these differences:
  - dependency `@sta/domain: workspace:*`;
  - an extra export `"./testing"` → `{ "@sta/source": "./src/testing/index.ts", "types": "./dist/testing/index.d.ts", "default": "./dist/testing/index.js" }`;
  - `src/testing/index.ts` (`export {}`).
- [X] T006 [P] Create the `packages/contracts` package files the same way as T004, as `@sta/contracts`, with dependency `zod` (v4) and nothing else.
- [X] T007 [P] Create the `packages/infrastructure` package files the same way as T004, as `@sta/infrastructure`:
  - **dependencies**: `@sta/domain`, `@sta/application` (`workspace:*`), `zod`, `pino`, `prisma`, `@prisma/client`, `@prisma/adapter-pg`, `pg`, `ioredis`, `uuid`; devDependency `@types/pg`;
  - **`files`**: `["dist", "prisma", "prisma.config.ts"]`;
  - **scripts**: `db:generate` (`prisma generate`), `postinstall` (`prisma generate`), `db:migrate` (`prisma migrate deploy`), `db:migrate:dev` (`prisma migrate dev`), `db:seed` (`node --import @swc-node/register/esm-register prisma/seed.ts`).
- [X] T008 [P] Create `apps/api/package.json` and `apps/api/tsconfig.json` + `tsconfig.build.json` (`@sta/api`, private, `"type": "module"`):
  - **dependencies**: `@sta/domain`, `@sta/application`, `@sta/infrastructure`, `@sta/contracts` (`workspace:*`), `@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`, `@nestjs/swagger`, `reflect-metadata`, `rxjs`, `express`, `pino-http`, `zod`; devDependency `@types/express`;
  - **scripts**:
    - `dev`: `node --watch --import @swc-node/register/esm-register --conditions=@sta/source src/main.ts`;
    - `build`: `tsc -p tsconfig.build.json`;
    - `start`: `node dist/main.js`;
    - `typecheck`.
- [X] T009 [P] Create `apps/worker/package.json` and its tsconfig files the same way as T008, as `@sta/worker`. Dependencies are the T008 list **minus** `@nestjs/platform-express`, `@nestjs/swagger`, `express`, `pino-http`.
- [X] T010 [P] Scaffold `apps/web` (`@sta/web`, ESM):
  - **`package.json`**:
    - dependencies: `react`, `react-dom`, `react-router`, `@tanstack/react-query`, `@sta/contracts` (`workspace:*`), `tailwindcss`, `@tailwindcss/vite`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`;
    - devDependencies: `vite`, `@vitejs/plugin-react`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom`, `@types/react`, `@types/react-dom`.
  - **Entry files**: `index.html`, `src/main.tsx` (renders a placeholder `<div>`), `src/index.css` (Tailwind import).
  - **`tsconfig.json`**: `moduleResolution: Bundler`, `customConditions ["@sta/source"]`, `jsx react-jsx`.
  - **`components.json`**: shadcn/ui configuration with alias `@/shared/ui`.
  - **`vite.config.ts`**:
    - `resolve.conditions: ["@sta/source", ...defaultClientConditions]`;
    - `server.port 5173`;
    - `server.proxy` for `/api`, `/health`, `/ready`, `/docs` → `process.env.API_PROXY_TARGET ?? "http://localhost:3000"`;
    - alias `@` → `src`.
  - **Scripts**: `dev` (`vite`), `build` (`vite build`), `typecheck` (`tsc --noEmit`).
- [X] T011 [P] Create `eslint.config.mjs`, `.prettierrc.json` and `.prettierignore`:
  - **`eslint.config.mjs`** (flat config, research R15):
    - `typescript-eslint` type-aware rules for `packages/**` and `apps/{api,worker}/**`;
    - `eslint-plugin-react-hooks` for `apps/web/**`;
    - `@typescript-eslint/no-explicit-any: error`;
    - `@typescript-eslint/ban-ts-comment` with `ts-ignore: true`, `ts-expect-error: "allow-with-description"`, `minimumDescriptionLength: 10`;
    - ignore `**/dist`, `**/generated`, `tooling/arch/fixtures`.
  - **`.prettierignore`**: generated and dist folders.
  - **Scripts**: wire `pnpm lint` = `eslint . && prettier --check .` and `pnpm format` = `prettier --write .`.
- [X] T012 [P] Create `vitest.config.ts` with `test.projects`, per the table in research R14:
  - **Projects** `unit`, `contract`, `integration`, `e2e`: node environment, `unplugin-swc` plugin (decorator metadata), `resolve.conditions: ["@sta/source"]`.
  - **Project `web`**: jsdom environment, setup file `apps/web/src/test/setup.ts` importing `@testing-library/jest-dom/vitest`. Create that file.
  - **Timeouts**: `testTimeout` 120000 for `integration` and `e2e`.
  - **Empty projects**: `passWithNoTests: true` until tests exist.
- [X] T013 [P] Update `.gitignore` and `.dockerignore`:
  - **`.gitignore`** (research R17): add `**/src/persistence/prisma/generated`, `*.tsbuildinfo`, `.pnpm-store`, `.env.*` with `!.env.example`.
  - **`.dockerignore`** (research R3): add `**/node_modules`, `**/dist`, `.specify`, `specs`, `.git`, `.env`, and keep `*.md`.
- [X] T014 Run `pnpm install`. Confirm that `pnpm lint`, `pnpm typecheck` and `pnpm test:unit` each exit 0 on the empty skeleton. Commit `pnpm-lock.yaml`.

**Checkpoint**: the workspace installs, lints, type-checks and runs an (empty) test suite.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: the ports, adapters, HTTP pipeline core and app bootstraps that every story builds
on.

**⚠️ CRITICAL**: no user-story work starts until this phase is complete.

### Domain (`packages/domain`, LAYER: domain)

- [X] T015 [P] Write failing tests in `packages/domain/src/errors/domain-error.unit.test.ts` for an abstract `DomainError`. Use a test subclass, and check that it:
  - exposes `code`, `message`, optional `details` (`{ path, message }[]`) and optional `cause`;
  - is `instanceof DomainError` and `instanceof Error`;
  - has `name` equal to the subclass name;
  - is recognised by `isDomainError(x)`.
- [X] T016 Implement `DomainError` and `isDomainError` in `packages/domain/src/errors/domain-error.ts` and export them from `packages/domain/src/index.ts` (data-model §3).

### Application ports and test doubles (`packages/application`, LAYER: application)

- [X] T017 [P] Create the port interfaces, each with a `Symbol` DI token, under `packages/application/src/ports/`, and export them from `src/index.ts`:
  - **`clock.ts`**: `Clock { now(): Date; delay(ms: number, signal?: AbortSignal): Promise<void> }`. `delay` rejects with `signal.reason` when aborted. Token `CLOCK`.
  - **`id-generator.ts`**: `IdGenerator { next(): string }`. Token `ID_GENERATOR`.
  - **`logger.ts`**: `Logger` with `debug`, `info`, `warn`, `error`, `fatal(event: string, fields?: Record<string, unknown>, msg?: string)` and `child(bindings)`. Token `LOGGER`.
  - **`correlation-context.ts`**: `CorrelationContext { run<T>(id: string, fn: () => T): T; currentId(): string | undefined }`. Token `CORRELATION_CONTEXT`.
  - **`health-indicator.ts`**: `HealthIndicator { readonly name: string; check(signal: AbortSignal): Promise<void> }`. Token `HEALTH_INDICATORS`.
- [X] T018 [P] Write the reusable Clock contract suite in `packages/application/src/testing/clock.contract.ts`, plus the structural type `TestApi = { describe, it, expect }` in `packages/application/src/testing/test-api.ts`. Export `describeClockContract(t: TestApi, label, setup)`, where `setup` returns `{ clock, advance(ms): Promise<void> }`. **The suite imports nothing from `vitest`**; callers pass `{ describe, it, expect }` from their own test file (Principle I; see the exception note in [contracts/architecture-rules.md](./contracts/architecture-rules.md)). It asserts that:
  - `now()` returns a fresh `Date` each call (mutating one does not affect the next);
  - time never goes backwards;
  - `delay(ms)` resolves only after `advance(ms)`;
  - `delay(0)` resolves;
  - `delay` rejects promptly when its signal aborts.
- [X] T019 [P] Write failing tests:
  - `packages/application/src/testing/fake-clock.unit.test.ts`: `set(date)`; `advance(ms)` resolves due delays in due-time order; pending delays stay pending.
  - `packages/application/src/testing/fake-clock.contract.test.ts`: runs `describeClockContract` against `FakeClock`.
- [X] T020 Implement `FakeClock` in `packages/application/src/testing/fake-clock.ts`, and `InMemoryLogger` in `packages/application/src/testing/in-memory-logger.ts`:
  - `InMemoryLogger` records `{ level, event, fields, msg }`;
  - `child()` merges bindings into the fields of later entries;
  - it takes a `level` option, and entries below that level are dropped.

  Also create the Logger contract suite `packages/application/src/testing/logger.contract.ts` (Constitution V: `Logger` has two implementations). It exports `describeLoggerContract(t: TestApi, label, setup)`, where `setup(level)` returns `{ logger, entries(): { level, event, fields, msg }[] }`, and asserts that:
  - each level method records its level and event;
  - fields are preserved;
  - `msg` defaults to the event;
  - `child()` bindings appear on the child's entries and not on the parent's;
  - with `level: "info"`, `debug` entries are suppressed.

  Add `packages/application/src/testing/in-memory-logger.contract.test.ts`, which runs the suite against `InMemoryLogger`. Export `FakeClock`, `InMemoryLogger` and the suites from `packages/application/src/testing/index.ts`.

### HTTP contracts (`packages/contracts`, LEAF)

- [X] T021 [P] Write failing tests:
  - `packages/contracts/src/errors.unit.test.ts`: `ErrorEnvelopeSchema` accepts a valid envelope; rejects a missing `correlationId`; rejects empty `details`; rejects unknown keys (strict); `ErrorCode` has exactly the 5 codes from data-model §3.
  - `packages/contracts/src/correlation.unit.test.ts`: `CORRELATION_ID_PATTERN` accepts a UUID and `demo-123`; rejects `""`, a value containing a tab or newline, and a 129-character value.
- [X] T022 Implement `packages/contracts/src/errors.ts` (`ErrorCode` zod enum, strict `ErrorEnvelopeSchema`, inferred types) and `packages/contracts/src/correlation.ts`:
  - `CORRELATION_ID_HEADER = "X-Correlation-Id"`;
  - `CORRELATION_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/`.
  Export both from `src/index.ts`.

### Infrastructure adapters (`packages/infrastructure`, LAYER: infrastructure)

- [X] T023 [P] Implement `SystemClock` (`Date`, plus `setTimeout` with abort support) in `packages/infrastructure/src/time/system-clock.ts`. Add `system-clock.contract.test.ts` running `describeClockContract` from `@sta/application/testing`, where `advance` waits real milliseconds (use small values).
- [X] T024 [P] Implement `UuidV7IdGenerator` (package `uuid`, `v7`) in `packages/infrastructure/src/ids/uuid-v7-id-generator.ts`. Add `uuid-v7-id-generator.unit.test.ts`: it matches the UUID v7 format, and successive ids sort ascending.
- [X] T025 [P] Write failing tests in `packages/infrastructure/src/config/load-config.unit.test.ts`, covering data-model §1 and [contracts/configuration.md](./contracts/configuration.md):
  - defaults applied, and integers coerced to typed values;
  - `SCHEDULER_ENGINE=bullmq` without `REDIS_URL` → issue `REDIS_URL: required when SCHEDULER_ENGINE=bullmq`; `db` without `REDIS_URL` → valid;
  - several bad variables → **all** reported in one `ConfigError.issues`;
  - reason texts exactly as in the contract;
  - a sentinel value `S3CRET-SENTINEL` placed in every invalid variable never appears in any issue;
  - empty string treated as absent;
  - unknown variables ignored;
  - the returned object is frozen;
  - `apiSchema` includes `PORT` and `HTTP_BODY_LIMIT_KB`; `workerSchema` includes `WORKER_HEARTBEAT_FILE`.
- [X] T026 Implement the config schemas and loader:
  - **`packages/infrastructure/src/config/schema.ts`**: `baseSchema`, `apiSchema`, `workerSchema` (zod v4), mapping env names to camelCase fields (data-model §1).
  - **`packages/infrastructure/src/config/load-config.ts`**: `loadConfig(schema, env)` returning a frozen config; `ConfigError` with `issues: { variable, reason }[]`, whose reasons are built from issue codes and never from input values.
  - Export `ApiConfig`, `WorkerConfig`, `loadConfig`, `ConfigError` from `src/index.ts`.
- [X] T027 Create `.env.example` at the repository root:
  - **Service variables**: every variable in [contracts/configuration.md](./contracts/configuration.md), each preceded by a comment giving its meaning and default. Use local-dev values: `DATABASE_URL=postgresql://app:app@localhost:5432/app`, `REDIS_URL=redis://localhost:6379`.
  - **Compose-only variables**: `POSTGRES_USER=app`, `POSTGRES_PASSWORD=app`, `POSTGRES_DB=app`, under a "compose only" heading.
- [X] T028 [P] Implement `AlsCorrelationContext` (`AsyncLocalStorage`) in `packages/infrastructure/src/observability/als-correlation-context.ts`. Write the unit test `als-correlation-context.unit.test.ts` first. It checks that:
  - `run` binds the id;
  - nested `run` shadows the outer id only inside the inner call;
  - `currentId()` is `undefined` outside any `run`;
  - the id survives `await` and `setTimeout`.
- [X] T029 [P] Implement `PinoLogger` (port `Logger`) in `packages/infrastructure/src/observability/pino-logger.ts`. Write the unit test `pino-logger.unit.test.ts` first, capturing output through an injected destination stream.
  - **Constructor options**: `{ service, level, pretty, getCorrelationId?: () => string | undefined, destination? }`.
  - **Output**: ISO `time`, level label, `service`, `event`, `msg` (defaulting to the event).
  - **`mixin`**: adds `correlationId` when `getCorrelationId()` returns one.
  - **`child`**: bindings are merged.
  - **Level**: `level` is respected.
  - **Pretty output**: the `pino-pretty` transport only when `pretty`.
  - **Raw access**: expose `raw` (the underlying pino instance) for the api's pino-http wiring.
  - **Contract**: add `packages/infrastructure/src/observability/pino-logger.contract.test.ts`, which runs `describeLoggerContract` (T020) against `PinoLogger` by parsing destination-stream lines into entries.
- [X] T030 Set up Prisma in `packages/infrastructure` (research R11):
  - `prisma/schema.prisma`: `datasource db { provider = "postgresql" }`; generator `prisma-client` with `output = "../src/persistence/prisma/generated"` and `moduleFormat = "esm"`; no models.
  - `prisma.config.ts`: schema path, migrations path, `datasource.url` from `DATABASE_URL`.
  - `prisma/migrations/0000_baseline/migration.sql`: comment-only empty migration, created with `prisma migrate dev --create-only --name baseline` and renamed. Include the generated `migration_lock.toml`.
  - `prisma/seed.ts`: connects, logs `seed.nothing_to_seed`, disconnects, exits 0.
  - `src/persistence/prisma/prisma-client.factory.ts`: `createPrismaClient({ databaseUrl, connectionTimeoutMs })`, using the `PrismaPg` adapter.
  - Run `pnpm db:generate`.
- [X] T031 Write and pass the integration test `packages/infrastructure/src/persistence/prisma/migrations.int.test.ts` (FR-003). Using Testcontainers `postgres:17-alpine`, it checks that:
  - `prisma migrate deploy` on an empty DB records `0000_baseline` in `_prisma_migrations`;
  - a second deploy is a no-op;
  - running the seed twice exits 0 both times.
- [X] T032 [P] Implement `createRedisClient({ redisUrl, connectTimeoutMs })` in `packages/infrastructure/src/redis/redis-client.factory.ts` (research R8). Options:
  - `lazyConnect: true`, `enableOfflineQueue: false`, `maxRetriesPerRequest: 1`;
  - `retryStrategy`: capped backoff ≤ 1000 ms, so it never gives up.
  Export it from `src/index.ts`.

### API bootstrap (`apps/api`, COMPOSITION ROOT)

- [X] T033 Create the api composition modules:
  - **`apps/api/src/composition/config.module.ts`**: global dynamic module `ConfigModule.forRoot(config)` providing `APP_CONFIG`.
  - **`apps/api/src/composition/observability.module.ts`**: global module providing `CLOCK` → `SystemClock`, `ID_GENERATOR` → `UuidV7IdGenerator`, `CORRELATION_CONTEXT` → `AlsCorrelationContext`, and `LOGGER` → `PinoLogger` with `service: "api"`, the config's level and pretty setting, and `getCorrelationId` from the context.
  - **`apps/api/src/composition/nest-logger.adapter.ts`**: implements Nest `LoggerService` by forwarding to the `Logger` port with event `nest.<context>`.
- [X] T034 [P] Write failing tests in `apps/api/src/http/correlation.middleware.unit.test.ts` for `createCorrelationMiddleware(context, ids)`:
  - a valid incoming header is reused;
  - a missing header → the id comes from `ids.next()`. Use an **inline** stub (`{ next: () => "gen-1" }`) declared in this test file; do not add a shared `IdGenerator` fake (see global rules);
  - an invalid header (tab, 129 chars) → replaced;
  - the response header is set **before** `next()` runs;
  - `next()` executes inside `context.run(id, …)`.
- [X] T035 Implement `createCorrelationMiddleware` in `apps/api/src/http/correlation.middleware.ts`, using `CORRELATION_ID_HEADER` and `CORRELATION_ID_PATTERN` from `@sta/contracts`.
- [X] T036 [P] Write failing tests in `apps/api/src/http/all-exceptions.filter.unit.test.ts` for the filter core:
  - `ServiceUnavailableError(details)` → 503 `SERVICE_UNAVAILABLE` with those details;
  - an unknown `Error` → 500 `INTERNAL_ERROR` with the message `"An unexpected error occurred"`, no stack in the body, and an `http.unhandled_error` log with `err` (use `InMemoryLogger`);
  - the body's `correlationId` equals `context.currentId()`;
  - every body parses with `ErrorEnvelopeSchema`.
- [X] T037 Implement the filter core and its supporting files:
  - **`apps/api/src/http/service-unavailable.error.ts`**: carries `details`.
  - **`apps/api/src/http/domain-error-status.ts`**: `DOMAIN_ERROR_STATUS: Readonly<Record<string, number>>`, empty in 001, plus a `DOMAIN_ERROR_STATUS` DI token. Provide the map as an injectable value provider in `AppModule`, so the filter receives it through DI.
  - **`apps/api/src/http/all-exceptions.filter.ts`**: a `@Catch()` filter with an envelope builder, the 503 and 500 paths, and an injected `Logger` and `CorrelationContext`.
- [X] T038 Create the api HTTP pipeline and entry point:
  - **`apps/api/src/http/configure-http-app.ts`**: `configureHttpApp(app, deps)`. It registers, in this order (research R6):
    1. the correlation middleware;
    2. a placeholder slot for request logging (filled by T083, checked by T095);
    3. `express.json({ limit: \`${httpBodyLimitKb}kb\` })`.
    It does **not** use `setGlobalPrefix` (amended during implementation: Nest mounts its not-found handler under the global prefix, so unknown non-prefixed paths got Express's HTML 404 instead of the envelope). Business controllers use `API_PREFIX` in their own path. It registers the filter **through DI**: `AllExceptionsFilter` is a provider in `AppModule` with its injected `LOGGER`, `CORRELATION_CONTEXT` and `DOMAIN_ERROR_STATUS`, and `configureHttpApp` calls `app.useGlobalFilters(app.get(AllExceptionsFilter))`. This keeps DI and still catches errors raised in Express middleware such as the body parser (guarded by the 400 and 413 cases in T087).
  - **`apps/api/src/app.module.ts`**: `AppModule.forRoot(config)`.
  - **`apps/api/src/main.ts`**:
    1. `loadConfig(apiSchema, process.env)`;
    2. `NestFactory.create(AppModule.forRoot(config), { bodyParser: false, bufferLogs: true })`;
    3. `useLogger(NestLoggerAdapter)`;
    4. `configureHttpApp`;
    5. `listen(config.port)`.
    Log `app.starting` (`engine`, `nodeEnv`, `version`) and `app.ready` (`port`). Wrap `listen()` so that a failure such as `EADDRINUSE` is logged as `app.listen_failed` (fatal, with `err`), followed by `process.exit(1)`.
- [X] T039 Create the e2e harness `apps/api/test/support/create-test-app.ts`:
  - It builds a `TestingModule` from `AppModule.forRoot(testConfig)`, accepting provider overrides (for example `HEALTH_INDICATORS`) and an optional extra controller list.
  - It applies `configureHttpApp`, captures log records through a `PinoLogger` destination stream, and returns `{ app, http: supertest agent, logs(): object[] }`.
  - Add `apps/api/test/smoke.e2e.test.ts`: an unknown route returns any response carrying `X-Correlation-Id`. This proves the harness works.

### Worker bootstrap (`apps/worker`, COMPOSITION ROOT)

- [X] T040 Create the worker bootstrap:
  - **Composition modules** `apps/worker/src/composition/config.module.ts` and `observability.module.ts`: the same providers as the api's T033, with `service: "worker"`.
  - **`apps/worker/src/worker.module.ts`**: `WorkerModule.forRoot(config)`.
  - **`apps/worker/src/bootstrap.ts`**: `bootstrapWorker(config, overrides?)` creates the context with `NestFactory.createApplicationContext` and logs `app.starting` inside `context.run(ids.next(), …)`.
  - **`apps/worker/src/main.ts`**: `loadConfig(workerSchema, process.env)` → `bootstrapWorker`.

**Checkpoint**: `pnpm dev` starts api and worker, and `pnpm test` is green.

---

## Phase 3: User Story 2 — Know whether a service is alive and ready (Priority: P1) 🎯 MVP part 1

**Goal**: `GET /health` (liveness, no dependencies) and `GET /ready` (database + engine backing
store, each bounded at 2 s, 503 envelope when down), documented at `/docs`. The worker reports
the same readiness at startup.

**Independent Test**: run the api with Postgres and Redis up, then stop each one in turn:
- `/health` stays 200;
- `/ready` flips between 200 and 503, with the failing check in `details`;
- it recovers without a restart.

See [quickstart.md §4–5](./quickstart.md).

### Tests for User Story 2 ⚠️ write first, see them fail

- [X] T041 [P] [US2] Write failing tests in `packages/application/src/use-cases/check-readiness.unit.test.ts`, using `FakeClock`, `StubHealthIndicator` and `InMemoryLogger`. Cover:
  - all indicators ok → `{ ready: true, checks: { database: "ok", engine: "ok" }, engine: "bullmq" }`;
  - one rejects → that check is `down`, plus a `readiness.check_failed` log with `reason: "error"`;
  - one hangs past `timeoutMs` → `down` with `reason: "timeout"`, and its `AbortSignal` is aborted;
  - indicators start in parallel (both are called before either settles);
  - the result is independent of indicator order.
- [X] T042 [P] [US2] Create the reusable HealthIndicator contract suite `packages/application/src/testing/health-indicator.contract.ts`: `describeHealthIndicatorContract(t: TestApi, label, setup)` (it imports nothing from `vitest`, like T018), where setup provides `makeUp()` and `makeDown()`. It asserts that:
  - an up indicator resolves;
  - a down indicator rejects;
  - aborting the signal settles the check promptly (≤ 100 ms after abort).

  Also add:
  - `StubHealthIndicator` (`up` / `down` / `hang` modes) in `packages/application/src/testing/stub-health-indicator.ts`, exported from `src/testing/index.ts`;
  - `packages/application/src/testing/stub-health-indicator.contract.test.ts`.
- [X] T043 [P] [US2] Write failing tests in `packages/contracts/src/health.unit.test.ts`. `LivenessResponseSchema` and `ReadinessResponseSchema` accept the 200 examples in [contracts/http-api.openapi.yaml](./contracts/http-api.openapi.yaml), and reject extra keys and unknown engine names.
- [X] T044 [P] [US2] Write failing integration tests that run `describeHealthIndicatorContract` against real containers (Testcontainers `postgres:17-alpine`, `redis:7-alpine`). Also check that:
  - after `container.stop()`, `check()` rejects within the timeout;
  - after `container.restart()`, it resolves again **without** recreating the client (FR-018), within 5 s of the container accepting connections again. Poll `check()` every 250 ms and assert the first success arrives in ≤ 5000 ms (SC-004).

  Files:
  - `packages/infrastructure/src/health/prisma-health-indicator.int.test.ts`;
  - `packages/infrastructure/src/health/redis-health-indicator.int.test.ts`.
- [X] T045 [P] [US2] Write failing e2e tests in `apps/api/test/health.e2e.test.ts`, using `create-test-app` and overriding `HEALTH_INDICATORS` with stubs:
  - `GET /health` → 200 `{status:"ok"}` with `Cache-Control: no-store`, **even with all stubs down**, in under 1 s;
  - `GET /ready`, all up → 200 matching `ReadinessResponseSchema`, with `engine.name` from config;
  - database down → 503 envelope `SERVICE_UNAVAILABLE` with `details: [{path:"checks.database",message:"down"}]`;
  - engine down → `details: [{path:"checks.engine",message:"down (engine: bullmq)"}]`;
  - with `SCHEDULER_ENGINE=db` → `engine.name` is `"db"`, and no Redis client provider is instantiated;
  - `GET /api/health` → 404 (both endpoints sit outside the prefix);
  - **real dependencies down at boot** (spec edge case), with **no stub overrides**: `DATABASE_URL=postgresql://x:y@127.0.0.1:1/db`, `REDIS_URL=redis://127.0.0.1:1`. The app boots, `/health` returns 200 in under 1 s, and `/ready` returns 503 with both checks down, in under 3 s.
- [X] T046 [P] [US2] Write failing tests in `apps/api/src/http/openapi.unit.test.ts`. The generated OpenAPI document contains the paths `/health` and `/ready` and the component `ErrorEnvelope`, and the `/ready` 503 response references `ErrorEnvelope` (FR-020).

### Implementation for User Story 2

- [X] T047 [US2] Implement `LivenessResponseSchema`, `ReadinessResponseSchema` and `CheckStatus` in `packages/contracts/src/health.ts`, matching [contracts/http-api.openapi.yaml](./contracts/http-api.openapi.yaml). Export them from `src/index.ts`.
- [X] T048 [US2] Implement the `CheckReadiness` use case in `packages/application/src/use-cases/check-readiness.ts` (plain class, no decorators):
  - constructor `(indicators: HealthIndicator[], clock: Clock, logger: Logger, options: { timeoutMs: number; engine: "bullmq" | "db" })`;
  - `execute(): Promise<ReadinessResult>`, per data-model §4;
  - each check races `clock.delay(timeoutMs, signal)` and aborts the loser.

  Export it from `src/index.ts`.
- [X] T049 [P] [US2] Implement the infrastructure health indicators in `packages/infrastructure/src/health/`. Export both from `src/index.ts`.
  - **`prisma-health-indicator.ts`**: `PrismaHealthIndicator(name, prisma)`, which runs `` $queryRaw`SELECT 1` `` and rejects on abort.
  - **`redis-health-indicator.ts`**: `RedisHealthIndicator(name, redis)`, which connects if `status === "wait"`, sends `PING`, and rejects on abort.
- [X] T050 [US2] Create the health composition module `apps/api/src/composition/health.module.ts`:
  - **`PRISMA_CLIENT`**: built with `createPrismaClient`, timeout = `readinessCheckTimeoutMs`; `$disconnect` in `onModuleDestroy`.
  - **`REDIS_CLIENT`**: registered **only** when `schedulerEngine === "bullmq"`; `quit()` on destroy.
  - **`HEALTH_INDICATORS`**: `[PrismaHealthIndicator("database"), engine === "bullmq" ? RedisHealthIndicator("engine") : PrismaHealthIndicator("engine")]`.
  - **`CheckReadiness`**: via `useFactory`, injecting `HEALTH_INDICATORS`, `CLOCK`, `LOGGER` and `APP_CONFIG`.

  Import the module in `AppModule`. **No eager connection**: no `$connect()` in `onModuleInit`, and the Redis client keeps `lazyConnect`, so the api boots while dependencies are down (proved by T045's real-dependency case).
- [X] T051 [US2] Implement `HealthController` in `apps/api/src/health/health.controller.ts`:
  - `GET /health` → `{status:"ok"}`;
  - `GET /ready` → `CheckReadiness.execute()`; ready → 200 body per contract; not ready → throw `ServiceUnavailableError`, with details for down checks only, and the engine message `down (engine: <name>)`.
  - Set `Cache-Control: no-store` on both.
- [X] T052 [US2] Implement `setupOpenApi(app)` in `apps/api/src/http/openapi.ts` (research R16):
  - `SwaggerModule` at `/docs`, with JSON at `/docs-json`;
  - components built from `z.toJSONSchema(...)` of `LivenessResponseSchema`, `ReadinessResponseSchema` and `ErrorEnvelopeSchema`;
  - `@ApiResponse({ schema: { $ref } })` on the controller methods.

  Call it from `configureHttpApp`; `/docs` stays at the root.
- [X] T053 [US2] Create the Bruno API collection in `api-collection/` (constitution Tech & Ops: the API collection reflects every endpoint change; research R18):
  - `bruno.json`;
  - `environments/local.bru` (`baseUrl: http://localhost:3000`);
  - `system/health.bru` and `system/ready.bru`;
  - `errors/not-found.bru` (`GET {{baseUrl}}/nope`).

  Each request has a `tests` block asserting the expected status code and the presence of the `X-Correlation-Id` response header. `ready.bru` includes, in its `docs` block, the 503 envelope examples from [contracts/http-api.openapi.yaml](./contracts/http-api.openapi.yaml).
- [X] T054 [US2] Wire the worker's startup readiness probe:
  - **`apps/worker/src/composition/health.module.ts`**: the same providers as T050.
  - **`apps/worker/src/bootstrap.ts`**: after `app.starting`, run `CheckReadiness.execute()` once inside the same correlation scope, and log `app.ready` with `engine` and `dependencies: { database, engine }`.
  - **Test**: write `apps/worker/src/bootstrap.unit.test.ts` first. It uses stub indicators and `InMemoryLogger`, and checks that `app.ready` reports the stub statuses and the configured engine.

**Checkpoint**: US2's acceptance scenarios pass via `pnpm test:e2e` and `pnpm test:integration`.

---

## Phase 4: User Story 1 — Start the whole system with one command (Priority: P1) 🎯 MVP part 2

**Goal**:
- `docker compose up --build` starts six healthy services, with either engine;
- the infra-only mode plus `pnpm dev` gives watch mode;
- the dashboard shell shows API readiness;
- the database survives restarts;
- api and worker shut down gracefully.

**Independent Test**: [quickstart.md §3, §7, §9, §10, §11](./quickstart.md) from a clean checkout.
`docker compose ps` shows all six services healthy, and `http://localhost:5173` shows "API ready".

### Tests for User Story 1 ⚠️ write first, see them fail

- [X] T055 [P] [US1] Write failing tests in `packages/infrastructure/src/lifecycle/graceful-shutdown.unit.test.ts` for `createGracefulShutdown({ close, logger, clock, graceMs, exit })` (FR-031):
  - the first signal logs `app.shutdown_started {signal}`, awaits `close()`, logs `app.shutdown_completed {durationMs, forced:false}` and calls `exit(0)`;
  - a second signal during shutdown is logged and ignored;
  - `close()` exceeding `graceMs` (advanced with `FakeClock`) → `forced:true` and `exit(1)`;
  - `close()` throwing → logged and `exit(1)`.

  Also write `apps/api/test/graceful-shutdown.e2e.test.ts`. Use a test-only `GET /api/__test__/slow` route (300 ms delay), registered only in that test file. Start that request, then call `shutdown("SIGTERM")` on the handle returned by `installApiShutdown(app, { …, exit: spy, processLike: new EventEmitter() })` (T058). Assert:
  - the in-flight request completes with 200;
  - a new connection afterwards is refused;
  - shutdown completes with `forced: false`, and the `exit` spy is called with 0 (FR-031).
- [X] T056 [P] [US1] Write failing tests for the worker heartbeat and healthcheck:
  - **`apps/worker/src/lifecycle/heartbeat.unit.test.ts`**: `Heartbeat(file, clock, fs-like writer)`. It writes `clock.now().getTime()` on start and every 5000 ms (advance `FakeClock`), and stops writing and removes the file on `stop()`.
  - **`apps/worker/src/healthcheck.unit.test.ts`**: the pure function `isHeartbeatFresh(contents: string | undefined, nowMs, maxAgeMs = 20000)`. Missing → false; non-numeric → false; age 19 s → true; age 21 s → false.
- [X] T057 [P] [US1] Write failing web tests:
  - **`apps/web/src/services/http-client.test.ts`** (mock `fetch`):
    - every request sends `X-Correlation-Id`, which matches `CORRELATION_ID_PATTERN`;
    - an envelope error body → `ApiError{status, code, message, details, correlationId}`;
    - a non-envelope error body → `ApiError` with code `UNKNOWN_ERROR`;
    - a rejected fetch → `ApiError` with code `NETWORK_ERROR` and status 0.
  - **`apps/web/src/services/health.service.test.ts`**: 200 → `{ ready: true, engine, checks }`; a 503 envelope → `{ ready: false, down: ["database"] }` and **not** thrown.
  - **`apps/web/src/features/system-status/components/ReadinessIndicator.test.tsx`**: renders "API ready" (ready); "API not ready" listing the down checks (503); "API unreachable" (network error), using a `QueryClientProvider` wrapper. Clicking "Recheck" triggers exactly one more request, and the button is disabled while fetching. **No polling**: with fake timers advanced 60 s, no extra request is made (Principle IX).

### Implementation for User Story 1

- [X] T058 [US1] Implement `createGracefulShutdown` in `packages/infrastructure/src/lifecycle/graceful-shutdown.ts` and export it.
  - **Api**: create `apps/api/src/lifecycle/install-api-shutdown.ts`, exporting `installApiShutdown(app, { logger, clock, graceMs, exit, processLike })`. It returns `{ shutdown(signal) }` and registers `SIGTERM`/`SIGINT` on `processLike`. The `close` function:
    1. stops accepting connections (`server.close`);
    2. calls `server.closeIdleConnections()`;
    3. awaits `app.close()`.
    On forced shutdown, `server.closeAllConnections()`.

    `main.ts` calls it with the real `process` and `process.exit`. The T055 e2e calls it with an `EventEmitter` and an `exit` spy, so the test process never exits. This is the single seam both use.
  - **Worker `bootstrap.ts`**: the same signals; `close` stops the heartbeat, then `app.close()`.
- [X] T059 [US1] Implement the worker heartbeat and healthcheck:
  - **`apps/worker/src/lifecycle/heartbeat.ts`**: the loop uses `clock.delay` with an abort signal.
  - **`apps/worker/src/healthcheck.ts`**: exports `isHeartbeatFresh`. When run as main, it reads `WORKER_HEARTBEAT_FILE` (default as in the config contract) and exits 0 or 1.
  - **Wiring**: start the heartbeat in `bootstrap.ts` after `app.ready`, and stop it on shutdown.
- [X] T060 [P] [US1] Create `apps/api/Dockerfile` (multi-stage, research R3) and `apps/api/docker-entrypoint.sh`:
  - **Base**: `node:22-alpine` with corepack pnpm.
  - **Stages**:
    1. `pnpm fetch`;
    2. `pnpm install --frozen-lockfile --offline`;
    3. `pnpm --filter @sta/api... build`;
    4. `pnpm deploy --filter @sta/api --prod /out`.
  - **Runtime**: runs as user `node`; `EXPOSE 3000`; `HEALTHCHECK` via a `node -e` fetch of `http://localhost:3000/health`.
  - **Entrypoint** (`#!/bin/sh`, `set -e`): `prisma migrate deploy --config node_modules/@sta/infrastructure/prisma.config.ts`, then `exec node dist/main.js`. T078 inserts the config check before the migrate step.
- [X] T061 [P] [US1] Create `apps/worker/Dockerfile`: the same stages as T060 for `@sta/worker`, without `EXPOSE`. `HEALTHCHECK CMD node dist/healthcheck.js`; `CMD ["node","dist/main.js"]`.
- [X] T062 [P] [US1] Create `apps/web/Dockerfile` and `apps/web/nginx.conf`:
  - **Dockerfile**: a build stage (`pnpm --filter @sta/web... build`), then an `nginx:alpine` runtime with `dist` copied to `/usr/share/nginx/html`.
  - **`nginx.conf`**:
    - listens on 80;
    - SPA fallback `try_files $uri /index.html`;
    - `location ~ ^/(api|health|ready|docs)` → `proxy_pass http://api:3000`, passing `X-Correlation-Id` through;
    - `HEALTHCHECK` via `wget -q --spider http://localhost/`.
- [X] T063 [US1] Create `docker-compose.yml` exactly per research R12:
  - **Services**: `postgres:17-alpine` (`pg_isready`), `redis:7-alpine` (`redis-cli ping`), `axllent/mailpit` (pinned tag; ports 8025 and 1025), `api` (port 3000), `worker`, `web` (`5173:80`).
  - **Ordering**: api and worker use `depends_on` postgres and redis with `condition: service_healthy`; web depends on api being healthy.
  - **Configuration**: `DATABASE_URL` built from the `POSTGRES_*` variables with host `postgres`; `REDIS_URL=redis://redis:6379`; `SCHEDULER_ENGINE: ${SCHEDULER_ENGINE:-bullmq}` on api and worker; `env_file: .env` optional.
  - **Volumes**: named `pgdata`, `files` → `/data/files` and `uploads` → `/data/uploads`, mounted in api and worker.
  - **Lifecycle**: `stop_grace_period: 15s`; `restart: unless-stopped` on api, worker and web.
- [X] T064 [US1] Implement the web services layer in `apps/web/src/services/`:
  - **`api-error.ts`**: the `ApiError` class.
  - **`http-client.ts`**: `request<T>(path, init, schema)`. It sets `X-Correlation-Id` via `crypto.randomUUID()`, parses success bodies with the given zod schema, and parses failures with `ErrorEnvelopeSchema`.
  - **`health.service.ts`**: `getReadiness()`, which maps a 503 envelope to `{ ready:false, down }`.
  - **`query-keys.ts`**: `systemKeys.readiness()`.
- [X] T065 [US1] Implement the web shell:
  - **Hook** `apps/web/src/features/system-status/hooks/use-readiness.ts`: `useQuery({ queryKey: systemKeys.readiness(), queryFn: getReadiness, staleTime: 0, refetchOnWindowFocus: true, retry: false })`. No `refetchInterval`, no `useEffect` (Principle IX, research R13).
  - **Component** `apps/web/src/features/system-status/components/ReadinessIndicator.tsx`: a shadcn `Badge`, plus a "Recheck" `Button` that calls `refetch()` and is disabled while fetching.
  - **shadcn/ui components** `card`, `badge`, `button` in `apps/web/src/shared/ui/`.
  - **App files**:
    - `apps/web/src/app/providers.tsx` (`QueryClientProvider`; list `staleTime` default 10 s; `refetchOnWindowFocus: false`);
    - `apps/web/src/app/layout.tsx` (header with app name, a navigation placeholder, `ReadinessIndicator`);
    - `apps/web/src/app/router.tsx` (route `/` → a welcome card; `*` → a "Page not found" card).
  - **Entry**: update `apps/web/src/main.tsx` to render it.
- [X] T066 [US1] Validate US1 end to end. Run [quickstart.md](./quickstart.md) §3 (six services healthy, dashboard shows "API ready"), §7 (engine switch to `db`), §9 (graceful shutdown, exit 0), §10 (persistence) and §11 (`pnpm dev` watch restart after editing `packages/application/src/use-cases/check-readiness.ts`). If the `node --watch` module tracking in §11 fails, apply the research R2 fallback and record the outcome in research.md.

**Checkpoint**: MVP done. US2 and US1 work together, and the stack is demonstrable.

---

## Phase 5: User Story 3 — Prevent layering violations automatically (Priority: P2)

**Goal**: `pnpm lint:arch` enforces every rule in
[contracts/architecture-rules.md](./contracts/architecture-rules.md), each proven by a fixture.

**Independent Test**: add any forbidden import from the dependency table → `pnpm lint:arch`
fails, naming the file and rule; remove it → it passes ([quickstart.md §2](./quickstart.md)).

### Tests for User Story 3 ⚠️ write first, see them fail

- [X] T067 [P] [US3] Create one minimal violating tree per rule under `tooling/arch/fixtures/<rule-name>/`. Each tree mirrors repository paths (`packages/<layer>/src/x.ts`, `apps/<app>/src/x.ts`) and contains an `expected.json` of `{ "tool": "depcruise" | "eslint", "rule": "<rule-name>" }`. The 13 rules:
  - **Import rules**: `domain-no-external` (imports `zod` and `node:fs`), `domain-only-self` (imports `../../application/src/x`), `application-only-domain` (imports `../../infrastructure/src/x`), `application-no-external` (imports `@nestjs/common`), `infrastructure-no-apps` (imports `../../../apps/api/src/x`), `infrastructure-no-contracts` (imports `../../contracts/src/x`), `contracts-no-backend` (imports `../../domain/src/x`), `contracts-only-zod` (imports `pino`), `web-only-contracts` (`apps/web/src/x.ts` imports `../../../packages/domain/src/x`), `apps-not-web` (`apps/api/src/x.ts` imports `../../web/src/x`), `no-circular` (`a.ts` ↔ `b.ts` in `packages/domain/src`).
  - **Syntax rules**: `no-process-access` (`packages/domain/src/x.ts` reads `process.env.X`), `no-clock-read` (`packages/application/src/x.ts` calls `Date.now()` and `new Date()`, plus a non-violating `new Date(value)` line).

  The external-import fixtures deliberately import packages that are **not** resolvable from the fixture's location under pnpm's non-hoisted layout (e.g. `zod`, `@nestjs/common`, `pino`). This proves that unresolvable bare specifiers are caught (T069).
- [X] T068 [US3] Write failing tests in `tooling/arch/arch-rules.unit.test.ts`:
  - for each fixture, run dependency-cruiser's `cruise()` API (with that fixture as `baseDir` and the repo's `.dependency-cruiser.cjs` rules) or ESLint's API (with `eslint.arch.config.mjs`), and assert **exactly** the expected rule is violated;
  - the real repository yields zero violations from both tools;
  - the set of rule names in `.dependency-cruiser.cjs` plus `eslint.arch.config.mjs` equals the set of fixture directory names;
  - the non-violating `new Date(value)` line produces no error.

### Implementation for User Story 3

- [X] T069 [US3] Create `.dependency-cruiser.cjs` with the 11 import rules from [contracts/architecture-rules.md](./contracts/architecture-rules.md), all `severity: "error"`, with path regexes anchored at `^packages/<layer>/` or `^apps/<app>/`. Options:
  - `tsConfig: { fileName: "tsconfig.base.json" }`;
  - `enhancedResolveOptions: { conditionNames: ["@sta/source", "require", "import", "node", "default"] }`;
  - `preserveSymlinks: false`, `doNotFollow: { path: "node_modules" }`;
  - `exclude: { path: "(^tooling/arch/fixtures|/dist/|/generated/)" }`.

  **Rule shape**: implement the external and layer rules as **path-based allow-lists** (`pathNot` / `path` on `to`), not `dependencyTypes`. A dependency the resolver cannot resolve keeps its bare name as its path (with `couldNotResolve: true`), so a path allow-list catches npm, core and unresolvable imports alike. Keep each pair disjoint, so every fixture trips exactly one rule:
  - `<layer>-no-external`: `to.pathNot: "^(packages|apps)/"` (plus the allowed-package exception for `contracts-only-zod`);
  - `<layer>-only-…`: `to.path: "^(packages|apps)/"` with `to.pathNot` listing the allowed layers.

  Test files may additionally import `vitest` and the package's own `src/testing`.
- [X] T070 [US3] Create `eslint.arch.config.mjs`, scoped to `packages/domain/src/**` and `packages/application/src/**`:
  - `no-restricted-globals` for `process`, with message prefix `[no-process-access]`;
  - `no-restricted-syntax` selectors `CallExpression[callee.object.name='Date'][callee.property.name='now']` and `NewExpression[callee.name='Date'][arguments.length=0]`, with message prefix `[no-clock-read]`;
  - `no-restricted-properties` for `performance.now`, with message prefix `[no-clock-read]`.
- [X] T071 [US3] Set the root script `lint:arch` = `depcruise packages apps tooling --config .dependency-cruiser.cjs && eslint --no-config-lookup -c eslint.arch.config.mjs packages/domain/src packages/application/src`. Run it on the repository and fix any real violation found, without weakening a rule.

**Checkpoint**: `pnpm lint:arch` is green, and every rule is proven by a fixture.

---

## Phase 6: User Story 4 — Refuse to start with bad configuration (Priority: P2)

**Goal**: api and worker (and the api container entrypoint) exit with code 78 before doing
anything, printing every invalid variable and never a secret value. `.env.example` provably
matches the schema.

**Independent Test**: start each service with a broken configuration. It exits 78 within 5 s,
and stderr names every bad variable ([quickstart.md §8](./quickstart.md)).

### Tests for User Story 4 ⚠️ write first, see them fail

- [X] T072 [P] [US4] Write failing tests in `packages/infrastructure/src/config/format-config-error.unit.test.ts` for `formatConfigError(service, error)`. It returns:
  - `record`: a single-line JSON with `level:"fatal"`, `event:"config.invalid"`, `service`, `issues` and `msg:"Invalid configuration"`;
  - `text`: the human block shown in data-model §1.

  The sentinel `S3CRET-SENTINEL` must not appear in either.
- [X] T073 [P] [US4] Write failing tests in `packages/infrastructure/src/config/env-example.unit.test.ts`. It parses the repository's `.env.example` (`KEY=` lines) and asserts that its keys equal the union of the `apiSchema` and `workerSchema` variable names plus the documented compose-only allow-list `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`. A key missing from either side fails, naming it.
- [X] T074 [P] [US4] Write failing spawned-process tests:
  - **`apps/api/test/config.e2e.test.ts`**:
    - spawn `node --import @swc-node/register/esm-register --conditions=@sta/source apps/api/src/main.ts` with `DATABASE_URL` empty, `SCHEDULER_ENGINE=kafka`, `PORT=abc` and `REDIS_URL=redis://u:S3CRET-SENTINEL@x`;
    - assert exit code 78 within 5 s;
    - assert stderr names `DATABASE_URL`, `SCHEDULER_ENGINE` and `PORT` and does not contain `S3CRET-SENTINEL`;
    - assert nothing listened on the port;
    - repeat for `apps/api/src/check-config.ts`.
  - **`apps/worker/test/config.e2e.test.ts`**: the same for `apps/worker/src/main.ts`, minus the port check.
  - **Port already in use** (spec edge case), in `apps/api/test/config.e2e.test.ts`: occupy the port with a plain `net.Server`, then start the api with valid config. Expect exit 1 within 5 s of the listen attempt (measured from the `app.starting` record, which precedes `listen()`; boot time from TypeScript source is excluded) and an `app.listen_failed` fatal record whose `err` mentions `EADDRINUSE`. (Amended during implementation: the record is on **stdout**, like every log record, per contracts/logging.md; only the pre-logger `config.invalid` output goes to stderr.)

### Implementation for User Story 4

- [X] T075 [US4] Implement `formatConfigError` in `packages/infrastructure/src/config/format-config-error.ts` and export it.
- [X] T076 [US4] Update `apps/api/src/main.ts` and `apps/worker/src/main.ts`. Wrap `loadConfig` so that a `ConfigError` writes `record` and then `text` to stderr and calls `process.exit(78)` before any Nest object is created. Any other error is rethrown.
- [X] T077 [US4] Create `apps/api/src/check-config.ts`. It runs the same load-and-exit path as `main.ts` and exits 0 when valid. Extract the shared helper to `apps/api/src/config/load-or-exit.ts`, used by both. Include `check-config.ts` in the api build output.
- [X] T078 [US4] Update `apps/api/docker-entrypoint.sh` to run `node dist/check-config.js` **before** `prisma migrate deploy` (research R11). Verify with [quickstart.md §8](./quickstart.md) that `docker compose run --rm -e DATABASE_URL= … api` exits 78 with no Prisma error output.

**Checkpoint**: misconfiguration never yields a half-started service.

---

## Phase 7: User Story 5 — Trace one request through structured logs (Priority: P3)

**Goal**:
- each request gets exactly one completion record;
- every record during a request carries its correlation id;
- secrets are redacted;
- the worker logs its lifecycle in the same format, inside correlation scopes.

**Independent Test**: send a request with `X-Correlation-Id: demo-123` and one without, then
filter the logs by each id. You get every record for that request and no others
([quickstart.md §4](./quickstart.md)).

### Tests for User Story 5 ⚠️ write first, see them fail

- [X] T079 [P] [US5] Write failing e2e tests in `apps/api/test/correlation-logging.e2e.test.ts`, using `create-test-app` log capture:
  - **AS1**: a valid `X-Correlation-Id: demo-123` → the response header is `demo-123`, and every captured record for the request has `correlationId: "demo-123"`.
  - **AS2**: no header → a UUID v7 in the header, equal to the records' id.
  - **AS3**: a header containing `\t` or 129 chars → replaced. The raw value appears in no record.
  - **AS4**: exactly one `http.request_completed` per request, with `method`, `path`, `statusCode` and `durationMs`. Include a 400 malformed-JSON request, which must still produce exactly one record.
  - **AS6**: `Authorization: Bearer S3CRET` and `Cookie: s=S3CRET` never appear unredacted.
  - **SC-008**: 20 concurrent requests with distinct ids → filtering by each id returns only that request's records.
- [X] T080 [P] [US5] Write failing unit tests:
  - **`packages/infrastructure/src/config/redact-url.unit.test.ts`**:
    - `postgresql://app:pw@h:5432/db` → `postgresql://app:****@h:5432/db`;
    - no credentials → unchanged;
    - an invalid URL → `"[INVALID URL]"`.
  - **Extend `packages/infrastructure/src/observability/pino-logger.unit.test.ts`**: every redaction path in [contracts/logging.md](./contracts/logging.md) renders `"[REDACTED]"`.
- [X] T081 [P] [US5] Write failing tests in `apps/worker/src/bootstrap.unit.test.ts` (extending T054's file). Run `bootstrapWorker` with stub indicators and a captured `PinoLogger` stream, then trigger shutdown, and assert:
  - `app.starting`, `app.ready`, `app.shutdown_started` and `app.shutdown_completed` are emitted;
  - each has `service:"worker"` and a non-empty `correlationId`;
  - `app.starting` and `app.ready` share one id.

### Implementation for User Story 5

- [X] T082 [US5] Implement `redactUrl` in `packages/infrastructure/src/config/redact-url.ts`. Add the pino `redact` paths from [contracts/logging.md](./contracts/logging.md) to `PinoLogger` (`censor: "[REDACTED]"`). Use `redactUrl` wherever a startup log mentions a connection target.
- [X] T083 [US5] Implement `createRequestLogging(logger: PinoLogger)` in `apps/api/src/http/request-logging.ts`, using `pino-http` with `logger: logger.raw`. Settings:
  - `autoLogging: true`;
  - `customLogLevel`: `error` for ≥ 500, otherwise `info`;
  - `customSuccessMessage` / `customErrorMessage` → `"request completed"`;
  - `customProps` → `{ event: "http.request_completed", method, path: req.path, statusCode, durationMs }`;
  - `serializers` replace `req` and `res` with `{}`, so headers are logged only through redaction;
  - `quietReqLogger: true`;
  - `genReqId` → the correlation id from the context.

  Register it in the reserved slot of `configureHttpApp`, **before** `express.json` (research R6). Remove any duplicate request logging.
- [X] T084 [US5] Update `apps/worker/src/bootstrap.ts` so that startup (`app.starting`, readiness probe, `app.ready`) runs in one `context.run(ids.next(), …)` scope and shutdown runs in its own scope. Every lifecycle event in [contracts/logging.md](./contracts/logging.md) must be emitted with the listed fields.

**Checkpoint**: logs alone are enough to trace any request.

---

## Phase 8: User Story 6 — Receive every error in the same shape (Priority: P3)

**Goal**:
- every failure category maps to the envelope through the single filter;
- validation errors carry field details;
- unexpected errors never leak details or crash the process.

**Independent Test**: unknown route, malformed body, oversized body and a thrown error each
return the envelope, with the body id equal to the header id, and the next request succeeds
([quickstart.md §6](./quickstart.md)).

### Tests for User Story 6 ⚠️ write first, see them fail

- [X] T085 [P] [US6] Extend `apps/api/src/http/all-exceptions.filter.unit.test.ts` with failing cases:
  - `NotFoundException` → 404 `NOT_FOUND` with message `Route <METHOD> <path> not found`;
  - a body-parser error `{ type: "entity.parse.failed" }` → 400 `VALIDATION_ERROR`, `"Request body is not valid JSON"`;
  - `{ type: "entity.too.large" }` → 413 `PAYLOAD_TOO_LARGE`;
  - `ZodError` → 400 `VALIDATION_ERROR`, with `details` mapping each issue path (joined with `.`, array indices as `[n]`) to its message;
  - a `DomainError` whose code is in an injected status map → that status and the error's own code/message/details;
  - an unmapped `DomainError` → 500 `INTERNAL_ERROR` plus an `http.unmapped_domain_error` warn log with `code`;
  - another `HttpException` 4xx → its status with `VALIDATION_ERROR`; 5xx → its status with `INTERNAL_ERROR`.
- [X] T086 [P] [US6] Write failing tests in `apps/api/src/http/zod-validation.pipe.unit.test.ts`. `new ZodValidationPipe(schema).transform(value)` returns the parsed value, and throws a `ZodError` on invalid input; the filter maps that `ZodError`.
- [X] T087 [P] [US6] Write failing e2e tests in `apps/api/test/error-envelope.e2e.test.ts`. Use `create-test-app` with a test-only `ThrowingController` at `GET /api/__test__/boom` (registered only in this test file) and `HTTP_BODY_LIMIT_KB=1`. Every case asserts the body parses with `ErrorEnvelopeSchema` and `error.correlationId` equals the `X-Correlation-Id` header (SC-003):
  - `GET /nope` → 404 `NOT_FOUND`;
  - `POST /health` → 404 `NOT_FOUND` (unsupported method);
  - `POST /nope` with body `{bad` → 400 `VALIDATION_ERROR`;
  - a 2 KB JSON body → 413 `PAYLOAD_TOO_LARGE`;
  - `GET /api/__test__/boom` → 500 `INTERNAL_ERROR` with a generic message; the body has no `stack` or `Error` text; the log has `http.unhandled_error` with `err.stack` and the request's correlation id;
  - the next `GET /health` → 200 (SC-007).
- [X] T088 [P] [US6] Write failing tests in `packages/infrastructure/src/lifecycle/process-handlers.unit.test.ts` for `installProcessHandlers({ processLike, logger, shutdown })`. Using an `EventEmitter` as `processLike`:
  - `unhandledRejection` → `process.unhandled_rejection` fatal log with `err`, then `shutdown("unhandledRejection", 1)`;
  - `uncaughtException` → `process.uncaught_exception`, likewise.

### Implementation for User Story 6

- [X] T089 [US6] Extend `apps/api/src/http/all-exceptions.filter.ts` with the mappings from research R7, in its stated order, to make T085 and T087 pass. Inject `DOMAIN_ERROR_STATUS` as a provider, so later features add entries without touching the filter.
- [X] T090 [US6] Implement `ZodValidationPipe` in `apps/api/src/http/zod-validation.pipe.ts`. It is exported for use by feature 002 controllers; no route uses it in 001.
- [X] T091 [US6] Implement `installProcessHandlers` in `packages/infrastructure/src/lifecycle/process-handlers.ts` and export it. Call it in `apps/api/src/main.ts` and `apps/worker/src/bootstrap.ts`, wired to each app's graceful shutdown with exit code 1. Extend `createGracefulShutdown` (T058) to accept an exit-code override if it doesn't already.

**Checkpoint**: all six stories pass independently, and `pnpm test` is fully green.

---

## Phase 9: Polish & Cross-Cutting Concerns

- [X] T092 Rewrite `README.md` (FR-033, research R17):
  - **Encoding**: convert it from UTF-16 LE/CRLF to UTF-8/LF, **preserving all existing content, including the user's uncommitted edits**.
  - **Getting started**: prerequisites (Docker; Node 22 with `corepack enable`); `cp .env.example .env`; full-stack start; the infra-only start with `pnpm dev`; the engine switch.
  - **Reference**: the quality-gate commands (from [contracts/developer-commands.md](./contracts/developer-commands.md)) and the dev URLs table (API, Swagger `/docs`, web, Mailpit).
  - **Roadmap**: tick `001`.
  - **API collection**: how to open `api-collection/` in Bruno and select the `local` environment.

  Show the diff to the user before committing.
- [X] T093 [P] Update the Commands section of `CLAUDE.md` to match [contracts/developer-commands.md](./contracts/developer-commands.md): add `pnpm build`, `pnpm format`, `pnpm db:migrate:dev`; keep the existing lines. Update `docs/architecture.md` §1 "Repository layout" to list `tooling/arch/` (architecture-rule fixtures).
- [X] T094 [P] Run three audit greps:
  - `process.env` occurs only in the files allowed by the global rules;
  - there is no `any`, and no `@ts-expect-error` without a description;
  - no secret-looking literal exists outside `.env.example` (dev-only values).

  Fix any finding.
- [X] T095 Confirm the pino-http slot reserved in T038 is filled exactly once (by T083), and that the order in `configure-http-app.ts` is correlation → request logging → `express.json`. Remove the placeholder comment.
- [X] T096 Run the full Definition-of-Done gate: `pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test`. Every Vitest project must be green, and there must be at least one passing test in each workspace (FR-004, SC-009). First **remove `passWithNoTests`** from `vitest.config.ts` (T012), and confirm that each project (`unit`, `web`, `contract`, `integration`, `e2e`) reports at least one executed test, so a mis-globbed project cannot pass silently. Fix failures without weakening tests or rules.
- [X] T097 Run [quickstart.md](./quickstart.md) §1–§11 end to end on a clean checkout, once with `SCHEDULER_ENGINE=bullmq` and once with `db`. Record the pass/fail result of each step in `specs/001-foundation/checklists/quickstart-run.md`, as evidence for feature 006. Also record the measured wall-clock time from a fresh clone to all six services healthy, excluding image and package download (SC-001 target: under 10 minutes).

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: depends on Setup. **Blocks all stories.**
- **US2 (Phase 3)**: depends on Foundational.
- **US1 (Phase 4)**: depends on Foundational **and US2**. Its compose health checks call
  `/health`, the dashboard consumes `/ready`, and the worker reports readiness.
- **US3 (Phase 5)**: depends on Setup only. It can run in parallel with Phase 2 onward. Running
  it early is recommended, so the rules guard all later code.
- **US4 (Phase 6)**: depends on Foundational. T078 depends on T060 (US1's entrypoint file).
- **US5 (Phase 7)**: depends on Foundational. T081 and T084 extend files from T054 (US2).
- **US6 (Phase 8)**: depends on Foundational. T091 depends on T058 (US1's graceful shutdown).
- **Polish (Phase 9)**: depends on all stories.

### Within each story

Tests (fail) → contracts/schemas → application use case → infrastructure adapters →
composition/wiring → validation.

### Key task-level dependencies

- T016 ← T015; T020 ← T018, T019; T022 ← T021; T026 ← T025.
- T031 ← T030; T035 ← T034; T037 ← T036; T038 ← T033, T035, T037; T039 ← T038.
- T048 ← T041, T042; T047 ← T043; T049 ← T044; T050 ← T048, T049; T051 ← T045, T047, T050; T052 ← T046, T051; T053 ← T051, T052.
- T058 ← T055; T059 ← T056; T063 ← T060–T062; T064, T065 ← T057, T047.
- T069, T070 ← T067, T068; T071 ← T069, T070.
- T075 ← T072; T076, T077 ← T074, T075; T078 ← T060, T077.
- T082 ← T080; T083 ← T079; T084 ← T081.
- T089 ← T085, T087; T090 ← T086; T091 ← T088, T058.

### Parallel opportunities

- **Setup**: T004–T013 are all [P] after T002–T003.
- **Foundational**:
  - T015, T017, T018, T021, T023–T025, T028, T029 and T032 are [P]. They are separate packages and files.
  - T034 and T036 are [P].
- **Across stories**: US3 can run alongside everything after Setup. After US2, the stories US4,
  US5 and US6 touch mostly distinct files and can proceed in parallel. The exceptions are the
  shared `bootstrap.ts` and `main.ts`; coordinate T076, T084 and T091.

---

## Parallel Example: User Story 2

```bash
# Tests first, all in different files:
Task: "T041 CheckReadiness unit tests in packages/application/src/use-cases/check-readiness.unit.test.ts"
Task: "T042 HealthIndicator contract suite + StubHealthIndicator in packages/application/src/testing/"
Task: "T043 health schema tests in packages/contracts/src/health.unit.test.ts"
Task: "T044 Prisma/Redis indicator integration tests in packages/infrastructure/src/health/"
Task: "T045 health e2e tests in apps/api/test/health.e2e.test.ts"
Task: "T046 OpenAPI test in apps/api/src/http/openapi.unit.test.ts"

# Then the independent implementations:
Task: "T047 health schemas in packages/contracts/src/health.ts"
Task: "T049 Prisma/Redis health indicators in packages/infrastructure/src/health/"
```

## Parallel Example: User Story 1

```bash
Task: "T055 graceful-shutdown tests in packages/infrastructure/src/lifecycle/"
Task: "T056 heartbeat + healthcheck tests in apps/worker/src/"
Task: "T057 web service + indicator tests in apps/web/src/"
# After the tests:
Task: "T060 apps/api/Dockerfile + docker-entrypoint.sh"
Task: "T061 apps/worker/Dockerfile"
Task: "T062 apps/web/Dockerfile + nginx.conf"
```

---

## Implementation Strategy

### MVP first (US2 + US1, both P1)

1. Phase 1 Setup → Phase 2 Foundational (**critical**: blocks everything).
2. Phase 3 US2 → validate with `pnpm test:e2e` and `pnpm test:integration`.
3. Phase 4 US1 → validate with quickstart §3, §7, §9–§11.
4. **Stop and demo.** The stack starts with one command, is healthy with either engine, and
   reports readiness.

### Incremental delivery

5. US3: the architecture guard (start it right after Setup if capacity allows).
6. US4: fail-fast configuration.
7. US5: log tracing guarantees.
8. US6: the complete error mapping and process safety.
9. Polish: README, docs, the full gate, a quickstart run on both engines.

Each phase ends at a checkpoint where `pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test`
must be green before moving on.

---

## Notes

- [P] = different files and no dependency on an incomplete task.
- The [USn] label maps each task to its spec story for traceability.
- See each test fail before implementing. Never weaken a test, lint rule or architecture rule to
  get green (CLAUDE.md).
- Tick tasks (`- [x]`) as they complete. If the code shows the spec or plan is wrong, stop and
  update the spec artifacts first.
