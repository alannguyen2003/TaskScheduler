# Spec Kit prompts — reference notes

> Ready-to-paste prompts for GitHub Spec Kit. They point the agent at the reference docs rather than repeating them. Edit freely.

---

## 0. One-time setup

```bash
# requires uv (https://docs.astral.sh/uv/)
uv tool install specify-cli --from git+https://github.com/github/spec-kit.git
cd schedule-task-app
specify init --here --integration claude   # run BEFORE copying CLAUDE.md and docs/ in
```

If `specify init` created its own `CLAUDE.md`, merge it into ours rather than overwriting. Use `specify init --help` if the flag names differ in your installed version.

---

## 1. `/speckit.constitution`

```
Create the constitution for "Schedule Task Application", a Node.js full-stack scheduled-task system. Principles (non-negotiable unless amended):

I. Clean Architecture. Packages domain → application → infrastructure, with apps/api and apps/worker as composition roots and packages/contracts as a separate HTTP-schema leaf shared with apps/web. Source dependencies point inward only. domain is pure TypeScript with no libraries; application depends only on domain; frameworks (NestJS, Prisma, BullMQ, Nodemailer) appear only in infrastructure and apps. Enforced by dependency-cruiser in CI.

II. Ports and adapters. Every external resource (database, queue, mail, file system, time, ids, randomness) is reached through a port declared in application. Use cases are plain classes with a single execute method and no framework decorators.

III. PostgreSQL is the source of truth. Scheduling engines only deliver due run attempts, at least once. Exactly-once execution is guaranteed by a conditional state transition (compare-and-set) in the database.

IV. Interchangeable engines. A BullMQ engine and a self-built DB-polling engine implement the same SchedulerPort, are selected globally by SCHEDULER_ENGINE, and must both pass one shared contract test suite. Retry, backoff, timeout, cron, misfire and overlap policies live in domain/application, never in an adapter.

V. Test-first where it matters. Domain and use cases have unit tests with in-memory fakes and a FakeClock; every port has a contract suite run against all implementations; main flows have e2e tests. No feature is done with failing tests, lint, type-check or architecture lint.

VI. Observability. Every request and every run attempt carries a correlation id through structured JSON logs. Errors use one envelope with stable codes; no error crashes the service.

VII. Safety. File access is sandboxed to configured directories; no real email outside production; no secrets in the repository; configuration validated at startup.

VIII. Simplicity. Prefer the smallest design that satisfies the spec; new dependencies, packages or endpoints need a stated reason in the plan.

IX. Frontend. Feature-based structure; all HTTP through a services layer; server state via TanStack Query; fetch only when needed (no effect-based fetching, gated queries, polling only for non-terminal runs while visible).

Governance: the constitution overrides plans and CLAUDE.md; amendments require an explicit decision recorded in the constitution with a version bump.
```

---

## 2. `/speckit.specify` per feature

Each prompt ends with: *"Use docs/requirements.md as background; it is reference material, not a spec. List any assumption you take from it explicitly."*

**001-foundation**
```
Set up the project foundation: pnpm monorepo with packages domain, application, infrastructure, contracts and apps api, worker, web; architecture lint enforcing the dependency rule; Docker Compose with postgres, redis, mailpit, api, worker, web; startup config validation; structured logging with correlation id propagation; a consistent error envelope; GET /health and GET /ready. No business features yet.
```

**002-schedule-api**
```
Let users and external systems create scheduled tasks (one-off or cron), push tasks idempotently, list and inspect tasks and their runs, and cancel, pause or resume them. Validate payloads per task type. Running tasks is out of scope; created runs are only handed to the scheduler port.
```

**003-scheduler-engine**
```
Execute due runs on time through a SchedulerPort with two interchangeable engines (BullMQ and DB polling) selected by SCHEDULER_ENGINE. Cover execution with timeout, retry with backoff, cron next-run materialization, overlap and misfire policies, stalled-run recovery, resync on startup, graceful shutdown, recording actual run times per attempt, and a contract test suite run against both engines. Use a stub executor; real task types are out of scope.
```

**004-task-handlers**
```
Implement the four task types — file read, multi-file import with upload, form fill from a JSON template, and email — as executors behind ports, with clear retryable vs permanent errors and the result shapes in docs/api-contract.md.
```

**005-web-dashboard**
```
Build the web dashboard: schedules list with filters, schedule detail with runs and attempts and lifecycle actions, a create form that adapts to task type and timing (one-off or cron with preview), and a push simulator demonstrating idempotency.
```

**006-deliverables**
```
Prepare submission material: complete OpenAPI docs, README (setup, both engines, tests), API collection with success and error cases, a test report with evidence per requirement, and a one-page architecture document.
```

---

## 3. `/speckit.plan` hint (append to every plan prompt)

```
Follow the constitution and CLAUDE.md. Use docs/architecture.md and docs/api-contract.md as reference input; where you deviate, say why. For every new piece of code, state which package/layer it belongs to.
```
