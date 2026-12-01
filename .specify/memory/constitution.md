<!--
Sync Impact Report
==================
Version change: (template, unversioned) → 1.0.0
Bump rationale: initial ratification; every placeholder replaced with project-specific content.

Principles (template slot → adopted title):
  [PRINCIPLE_1_NAME] → I. Clean Architecture (NON-NEGOTIABLE)
  [PRINCIPLE_2_NAME] → II. Ports and Adapters
  [PRINCIPLE_3_NAME] → III. PostgreSQL Is the Source of Truth
  [PRINCIPLE_4_NAME] → IV. Interchangeable Engines
  [PRINCIPLE_5_NAME] → V. Test-First Where It Matters
  (added)            → VI. Observability and Error Discipline
  (added)            → VII. Safety
  (added)            → VIII. Simplicity
  (added)            → IX. Frontend Discipline

Added sections:
  - Technology and Operational Constraints (template [SECTION_2_NAME])
  - Development Workflow and Quality Gates (template [SECTION_3_NAME])
  - Governance (filled)

Removed sections: none

Dependent artifacts (read the constitution at runtime; not modified by this command):
  ✅ .specify/templates/plan-template.md: "Constitution Check" gate reads this file
  ✅ .specify/templates/spec-template.md: no constitution-specific slots
  ✅ .specify/templates/tasks-template.md: no constitution-specific slots
  ✅ CLAUDE.md: precedence (constitution > specs > CLAUDE.md > docs) already consistent

Deferred TODOs: none
-->

# Schedule Task Application Constitution

## Core Principles

### I. Clean Architecture (NON-NEGOTIABLE)

- The backend is split into the packages `domain` → `application` → `infrastructure`.
  `apps/api` and `apps/worker` are the only composition roots. `packages/contracts` is a
  separate leaf holding HTTP schemas, shared by `apps/api` and `apps/web`.
- Source dependencies MUST point inward only:
  - `domain` MUST be pure TypeScript. It MUST NOT import any library, `node:*` module,
    `process.env`, or read the system clock (`Date.now()`, `new Date()`).
  - `application` MUST depend only on `domain`. It MUST NOT import `contracts`.
  - `infrastructure` MUST NOT import `apps/*` or `contracts`.
  - `contracts` MUST depend only on zod. `apps/web` MUST import only `contracts` from the
    backend packages.
- Frameworks and drivers (NestJS, Prisma, BullMQ, Redis, Nodemailer, the file system) MUST
  appear only in `infrastructure` and `apps/*`.
- Prisma models MUST NOT leave `infrastructure`. Mappers convert them to domain entities.
- These rules MUST be enforced by dependency-cruiser (`pnpm lint:arch`) in CI. A violation
  fails the build.

Rationale: an enforced dependency rule keeps business logic testable without infrastructure and
lets the scheduling engines, persistence and transport change independently.

### II. Ports and Adapters

- Every external resource MUST be reached through a port (a TypeScript interface plus a DI
  token) declared in `application`. This covers the database, the queue/scheduler, mail, the
  file system, time (`Clock`), id generation and randomness. The adapter lives in
  `infrastructure`.
- A use case MUST be a plain class with a single `execute(input)` method and no framework
  decorators. It is wired in the composition root (for example with `useFactory`).
- Entities MUST expose behaviour (for example `run.start(now)`). An invalid state transition
  MUST throw a `DomainError`. Only `apps/api` maps `DomainError` to HTTP.
- Controllers MUST only parse input with a `contracts` schema, map it, call a use case, and
  present the result. They MUST NOT contain business rules.

Rationale: ports make time, randomness and I/O replaceable by fakes. That makes behaviour
deterministic in tests and lets adapters be swapped.

### III. PostgreSQL Is the Source of Truth

- All schedule, run and attempt state MUST be persisted in PostgreSQL. No engine, cache or
  queue may hold state that cannot be rebuilt from the database.
- A scheduling engine only delivers due run attempts, *at least once*. Exactly-once
  execution MUST be guaranteed in the database, by:
  - a unique idempotency key on schedules;
  - a unique `(scheduleId, scheduledAt)` on runs;
  - a conditional state transition (compare-and-set) before a run starts.
- Every state write that guards execution MUST be conditional on the expected prior state.
- A delivery of a run that is no longer eligible MUST be a harmless no-op.

Rationale: making duplicate delivery harmless keeps engines simple and keeps work from being
lost when the system crashes, restarts or switches engine.

### IV. Interchangeable Engines

- A BullMQ engine and a self-built DB-polling engine MUST both implement the same
  `SchedulerPort`. The active engine MUST be selected globally by `SCHEDULER_ENGINE`
  (`bullmq` | `db`).
- Both engines MUST pass one shared engine contract test suite. A change that breaks either
  engine is not done.
- Retry, backoff, timeout, cron next-fire, misfire and overlap policies MUST live in
  `domain`/`application`. Adapters MUST NOT use engine-native equivalents (for example
  BullMQ retries or repeatable jobs) to implement these policies.

Rationale: when policy lives in the core, behaviour is identical across engines and fully
testable with a `FakeClock`. Adapters stay thin and replaceable.

### V. Test-First Where It Matters

- Domain entities, value objects and policies MUST have unit tests.
- Every use case MUST have unit tests with in-memory fakes. All time-dependent logic MUST
  use `FakeClock`, and randomness MUST be seeded.
- Every port with more than one implementation MUST have a contract suite that runs against
  all implementations (for example in-memory vs Prisma repositories, BullMQ vs DB engine).
- Main flows MUST have e2e/smoke tests. These include create → run → success per task type,
  retry → failed, the same push repeated N times, cancel/pause/resume, and two workers
  without duplicate execution.
- For domain and application code, the failing test SHOULD be written before the
  implementation.
- A feature MUST NOT be marked done while `test`, `lint`, `lint:arch` or `typecheck` fails.
  Tests, lint rules and architecture rules MUST NOT be weakened to get a green build.

Rationale: correctness of scheduling and idempotency depends on time and concurrency. Only
deterministic tests at the right layer can show that it holds.

### VI. Observability and Error Discipline

- Every HTTP request and every run attempt MUST carry a correlation id. The api accepts or
  generates `X-Correlation-Id` and echoes it back. The id that started a schedule MUST be
  traceable from the api through the engine to the worker.
- Logs MUST be structured JSON. Run-related entries MUST include `correlationId`,
  `scheduleId`, `runId`, `attempt`, `engine` and an `event` name.
- Every attempt MUST record `scheduledAt`, `startedAt`, `finishedAt` and `lagMs`.
- All API errors MUST use one error envelope with stable, documented codes. Unknown errors
  MUST map to `500 INTERNAL_ERROR`, logged with a stack trace that is never returned to the
  client.
- No request, job or executor error may crash the api or worker process. Task errors MUST
  be classified as retryable or permanent.

Rationale: a scheduled system fails asynchronously and out of sight. Correlated, structured
records are the only way to explain what ran, when, and why.

### VII. Safety

- File access MUST be sandboxed to `FILES_BASE_DIR` (read) and `UPLOADS_DIR` (uploads).
  Only relative paths are accepted. Traversal, absolute paths and symlinks leaving the base
  MUST be rejected.
- Uploads MUST be limited by size, file count and an extension/MIME allow-list.
- Real email MUST NOT be sent outside production. Development and tests use Mailpit.
- Secrets and `.env` files MUST NOT be committed. `.env.example` MUST document every
  variable.
- Configuration MUST be validated at startup with a schema. Invalid configuration MUST
  stop the process with a clear error.
- Payloads MUST be validated per task type before they are persisted.
- The original assignment text is classified. It MUST NOT be copied into the repository.

Rationale: the system reads files and sends email on behalf of external callers, so its blast
radius must be limited by construction.

### VIII. Simplicity

- Choose the smallest design that satisfies the active spec. Do not build speculative
  features or configuration.
- A new dependency, package, endpoint, or database table/column not already in the active
  plan MUST have a stated reason in that feature's `plan.md`.
- Adding a dependency to `domain` or `application` is a constitutional exception. It MUST
  be justified in the plan's Complexity Tracking table and approved before use.
- `any` and `@ts-ignore` MUST NOT be used without an adjacent comment explaining why.

Rationale: Clean Architecture already adds files and mapping code. Any further complexity must
pay for itself.

### IX. Frontend Discipline

- `apps/web` MUST use a feature-based structure (`src/features/<feature>`). Code moves to
  `shared/` only when more than one feature uses it.
- All HTTP MUST go through a single http client and per-resource service modules.
  Components and pages MUST NOT call `fetch` or axios directly.
- Server state MUST be managed with TanStack Query, using a query-key factory. Forms MUST
  validate with zod schemas from `@sta/contracts`.
- Fetch only when needed:
  - no data fetching in `useEffect`;
  - dependent queries gated with `enabled`;
  - mutations invalidate only the affected keys;
  - polling only while a run is non-terminal (`pending`, `running`, `retrying`) and the
    tab is visible.
- Times MUST be sent as ISO-8601 UTC and displayed in the browser's timezone.

Rationale: a predictable data layer keeps the dashboard simple, avoids redundant load on the
API, and keeps client and server validation identical.

## Technology and Operational Constraints

- **Stack**: pnpm workspaces; Node.js 22 LTS; TypeScript in `strict` mode; NestJS (only in
  `apps/api` and `apps/worker`); PostgreSQL with Prisma; BullMQ on Redis; zod; Pino with
  AsyncLocalStorage; Nodemailer; Vite + React with shadcn/ui, Tailwind, TanStack Query,
  TanStack Table and React Hook Form; Vitest, Supertest and Testcontainers;
  dependency-cruiser. Changing any stack element requires an amendment or explicit approval
  recorded in the feature plan.
- **Runtime**: `docker compose up --build` MUST start a healthy stack with `postgres`,
  `redis`, `mailpit`, `api`, `worker` and `web`, using either engine.
- **Health**: `GET /health` reports that the process is alive. `GET /ready` MUST check the
  database and the active engine's health, and return `503` when either is unavailable.
- **Time**: all times MUST be stored and transported in UTC. Cron expressions are 5-field
  and evaluated in an IANA timezone.
- **Migrations**: a migration that has been applied MUST NOT be edited. Schema changes ship
  as new migrations.
- **API documentation**: every endpoint MUST be described in OpenAPI (served at `/docs`), and
  the README and API collection MUST be updated when an endpoint changes.

## Development Workflow and Quality Gates

- **Spec-driven**: every feature follows the Spec Kit flow: specify → clarify (when needed) →
  plan → tasks → analyze → implement ⇄ converge. `analyze` is mandatory, and its CRITICAL
  and HIGH findings MUST be resolved before implementation.
- **No code without tasks**: production code MUST NOT be written without the feature's
  `tasks.md`; trivial lint or typo fixes are the only exception. One feature is active at a
  time. Tasks are ticked as they are completed.
- **Spec corrections**: when the code shows the spec or plan is wrong, work stops. The change
  is proposed, the spec artifacts are updated, and then work continues.
- **Layer statement**: every plan and every new piece of code MUST state which
  package/layer it belongs to.
- **Constitution Check**: each `plan.md` MUST pass a Constitution Check against Principles
  I–IX before design starts, and again after it. Every deviation MUST be listed with a
  justification in Complexity Tracking.
- **Definition of Done**:
  - the work matches its spec and `tasks.md` item;
  - `lint`, `lint:arch`, `typecheck` and `test` pass;
  - the engine contract suite passes for both engines;
  - new behaviour is tested at the right layer;
  - the compose stack is healthy;
  - OpenAPI, README and the API collection reflect any endpoint change.
- **Commits**: Conventional Commits, small, ideally one task each.

## Governance

- This constitution overrides every other project guidance. Precedence is: constitution >
  active `specs/` artifacts > `CLAUDE.md` > `docs/`. A conflict MUST be named and resolved
  explicitly (by `/speckit-clarify` or by asking). It MUST NOT be resolved silently.
- **Amendments** require an explicit decision. The decision is recorded in this file with an
  updated Sync Impact Report, a version bump and a new Last Amended date. Specs and plans
  that conflict with the amendment MUST be updated in the same change.
- **Versioning** follows semantic versioning:
  - MAJOR: a principle is removed or redefined in a backward-incompatible way;
  - MINOR: a principle or section is added, or guidance is materially expanded;
  - PATCH: clarifications and wording changes with no change in meaning.
- **Compliance review**: `/speckit-plan` runs the Constitution Check, `/speckit-analyze`
  flags constitution conflicts as CRITICAL, and every review MUST verify compliance with
  Principles I–IX. `CLAUDE.md` provides runtime development guidance consistent with this
  document.

**Version**: 1.0.0 | **Ratified**: 2026-12-01 | **Last Amended**: 2026-12-01
