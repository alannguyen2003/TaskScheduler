# Feature Specification: Project Foundation

**Feature Branch**: `001-foundation`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "Set up the project foundation: pnpm monorepo with packages domain, application, infrastructure, contracts and apps api, worker, web; architecture lint enforcing the dependency rule; Docker Compose with postgres, redis, mailpit, api, worker, web; startup config validation; structured logging with correlation id propagation; a consistent error envelope; GET /health and GET /ready. No business features yet."

## Overview

This feature delivers the empty but fully working skeleton of the Schedule Task Application.
It contains no scheduling behaviour. Instead it guarantees that every later feature starts
from a codebase that:

- builds, runs and tests with a small, fixed set of commands;
- refuses code that breaks the layering rules of the constitution;
- refuses to start with bad configuration;
- produces traceable, structured logs;
- answers every failure with the same error shape;
- tells an orchestrator whether it is alive and whether it is ready.

The primary "users" are the developers who build the next features, the reviewer/mentor who
evaluates the submission, and the container orchestrator that starts and monitors the
services. API clients (the future dashboard and external systems) benefit indirectly from
the error and correlation conventions.

## Clarifications

### Session 2026-12-01

- Q: When `GET /ready` answers 503, what body shape does it use? The constitution requires one
  error envelope; `docs/api-contract.md` showed a plain check report. → A: The standard
  error envelope with code `SERVICE_UNAVAILABLE` and one `details` entry per failing check
  (`path: checks.<name>`, `message: down`). The constitution wins; the reference doc is to
  be updated in the plan.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Start the whole system with one command (Priority: P1)

A developer or reviewer clones the repository, copies the example environment file, and
starts the complete system with a single command. Six services come up: the relational
database, the queue store, the mail catcher, the API, the worker and the web dashboard. All
of them report healthy. The developer can also start only the infrastructure services and
run the API, worker and web app on the host in watch mode.

**Why this priority**: nothing else can be built, tested or demonstrated until the system
starts reliably. It is also the first thing the reviewer does.

**Independent Test**: on a machine with only the container runtime and the package manager
installed, follow the README from a clean checkout. All six services are reported healthy,
and the web dashboard page loads in a browser.

**Acceptance Scenarios**:

1. **Given** a clean checkout and a copied example environment file, **When** the developer
   runs the full-stack start command, **Then** all six services start and each one reports
   healthy within 2 minutes of the images being available.
2. **Given** the infrastructure services are running, **When** the developer runs the
   development command, **Then** the API, worker and web app start in watch mode and pick up
   source changes without a manual restart.
3. **Given** the stack is running with the default engine setting, **When** the developer
   restarts it with the engine setting switched to the database-polling engine, **Then** the
   stack starts healthy again and the API and worker report the selected engine.
4. **Given** the stack is running, **When** the developer opens the web dashboard, **Then**
   it shows the application shell and the current readiness of the API.
5. **Given** the stack has been stopped and started again, **When** the database service
   comes back, **Then** previously stored data is still present (persistent volume).

---

### User Story 2 - Know whether a service is alive and ready (Priority: P1)

The container orchestrator, an operator or a monitoring tool asks the API two questions:
"is the process alive?" (liveness) and "can it serve traffic right now?" (readiness).
Readiness depends on the database and on the backing store of the selected scheduling
engine.

**Why this priority**: the orchestrator uses these signals to start dependents in order and
to restart unhealthy containers. "Healthy stack" in the Definition of Done is defined by
them.

**Independent Test**: call the liveness and readiness endpoints with all dependencies up,
then stop one dependency at a time and call readiness again.

**Acceptance Scenarios**:

1. **Given** the API process is running, **When** a client calls the liveness endpoint,
   **Then** it answers success with status "ok" without contacting any dependency, even if
   every dependency is down.
2. **Given** the database and the selected engine's backing store are reachable, **When** a
   client calls the readiness endpoint, **Then** it answers success with status "ready" and
   lists each check as "ok", including the name of the selected engine.
3. **Given** the database is unreachable, **When** a client calls the readiness endpoint,
   **Then** it answers 503 with the standard error envelope, code `SERVICE_UNAVAILABLE`, and
   a detail entry `checks.database` marked "down" (FR-019).
4. **Given** the engine setting selects the queue-based engine and the queue store is
   unreachable, **When** a client calls readiness, **Then** it answers 503 with the envelope
   and a detail entry `checks.engine` marked "down", naming the engine.
5. **Given** a dependency was down and comes back, **When** a client calls readiness again,
   **Then** it answers "ready" without the API being restarted.
6. **Given** a dependency does not answer, **When** readiness is checked, **Then** the check
   gives up after a bounded time and reports that dependency as "down" instead of hanging.

---

### User Story 3 - Prevent layering violations automatically (Priority: P2)

A developer accidentally makes an inner layer depend on an outer one. Examples: business
rules importing the database client, the application layer reading environment variables
directly, or the web app importing a backend package. The automated architecture check
fails with a message that names the offending file, the forbidden dependency and the rule
it breaks. The same check runs as part of the quality gate.

**Why this priority**: the constitution makes the dependency rule non-negotiable. Catching
violations from day one is much cheaper than unwinding them later. It does not block
running the system, so it ranks below Stories 1–2.

**Independent Test**: add, one at a time, a sample import that breaks each rule in the
dependency table. Each one makes the architecture check fail, and removing it makes the
check pass again.

**Acceptance Scenarios**:

1. **Given** the repository as delivered, **When** the architecture check runs, **Then** it
   passes with zero violations.
2. **Given** a file in the business-rules layer imports any third-party library, a platform
   module, reads environment variables or reads the system clock directly, **When** the
   check runs, **Then** it fails and names the file and the rule.
3. **Given** a file in the application layer imports a framework, an infrastructure library
   or the HTTP-contracts package, **When** the check runs, **Then** it fails.
4. **Given** the infrastructure layer imports an app or the HTTP-contracts package, **When**
   the check runs, **Then** it fails.
5. **Given** the HTTP-contracts package imports any backend layer, or the web app imports
   any backend package other than the HTTP contracts, **When** the check runs, **Then** it
   fails.
6. **Given** a circular dependency between modules, **When** the check runs, **Then** it
   fails.

---

### User Story 4 - Refuse to start with bad configuration (Priority: P2)

An operator starts the API or the worker with a missing, malformed or out-of-range setting.
Examples: no database address, an unknown engine name, a non-numeric port. The service
refuses to start, exits with a failure status and prints one clear message listing *every*
problem, so it can be fixed in one pass.

**Why this priority**: half-started services cause confusing later failures. Failing fast
is required by the constitution (Principle VII) and makes Stories 1–2 dependable.

**Independent Test**: start the API and the worker with different broken configurations.
Each exits before accepting any work, and the output names every invalid setting.

**Acceptance Scenarios**:

1. **Given** a required setting is missing, **When** the API or worker starts, **Then** it
   exits with a non-zero status before listening or consuming, and the message names that
   setting.
2. **Given** several settings are invalid at once, **When** the service starts, **Then** the
   message lists all of them, not only the first.
3. **Given** a secret setting (for example a connection string with a password) is invalid,
   **When** the error is printed, **Then** the secret value is not echoed.
4. **Given** an optional setting is absent, **When** the service starts, **Then** the
   documented default is used.
5. **Given** the example environment file, **When** a developer reads it, **Then** every
   setting the services read is listed, with its meaning and default.

---

### User Story 5 - Trace one request through structured logs (Priority: P3)

A developer investigating a problem takes the correlation id from an API response (or
supplies their own). They find every log line produced while handling that request by
filtering the logs on that id. Every log line is one machine-readable record with
consistent fields. The worker uses the same log format and the same correlation mechanism,
so later features can carry an id from the API to the worker.

**Why this priority**: it is essential for debugging scheduled work later, but nothing in
this feature is asynchronous yet, so its full value arrives with feature 003.

**Independent Test**: send a request with a chosen correlation id and one without. Both
responses carry an id (the chosen one, or a newly generated one), and every log line for
each request carries the same id.

**Acceptance Scenarios**:

1. **Given** a request carries a well-formed correlation id header, **When** the API handles
   it, **Then** the response carries the same id in its header and every log line for that
   request includes it.
2. **Given** a request has no correlation id, **When** the API handles it, **Then** a new
   unique id is generated, returned in the response header and used in every log line for
   that request.
3. **Given** a request carries a malformed or oversized correlation id, **When** the API
   handles it, **Then** the value is discarded and replaced by a generated id. The raw value
   is never written to logs unescaped.
4. **Given** any request completes, **When** logs are inspected, **Then** exactly one
   completion record exists, with method, path, status, duration and correlation id.
5. **Given** the worker starts, runs and shuts down, **When** logs are inspected, **Then**
   each lifecycle event is a structured record in the same format as the API, with the
   service name and a correlation id.
6. **Given** a request includes credentials or secrets in headers, **When** it is logged,
   **Then** those values are redacted.

---

### User Story 6 - Receive every error in the same shape (Priority: P3)

Every API client receives failures in one predictable envelope: a stable machine-readable
code, a human-readable message, optional field-level details and the correlation id. This
holds whether the failure is a bad request, an unknown route, an oversized body or an
unexpected crash. An unexpected crash never takes the service down and never leaks internal
details.

**Why this priority**: the dashboard and external integrations (features 002 and 005) rely
on it. It ships now so every later endpoint inherits it for free.

**Independent Test**: trigger each error category against the running API (unknown route,
malformed body, oversized body) and an unexpected error through an automated test. Every
response matches the envelope, and the API keeps serving afterwards.

**Acceptance Scenarios**:

1. **Given** a client calls a route that does not exist, **When** the API responds, **Then**
   it answers 404 with the envelope and a stable "not found" code.
2. **Given** a client sends a body that is not valid JSON, **When** the API responds,
   **Then** it answers 400 with the envelope and the validation error code.
3. **Given** a client sends a body larger than the configured limit, **When** the API
   responds, **Then** it answers 413 with the envelope and the "payload too large" code.
4. **Given** handling a request throws an unexpected error, **When** the API responds,
   **Then** it answers 500 with the envelope and the internal error code. The message is
   generic, no stack trace or internal detail is returned, the full error is logged with
   the correlation id, and the next request is served normally.
5. **Given** any error response, **When** the client reads it, **Then** the correlation id
   in the body equals the one in the response header.

---

### Edge Cases

- **Dependency not yet up at boot**: the API and worker MUST NOT crash in a loop when the
  database or queue store starts more slowly. The orchestrator starts them after their
  dependencies report healthy, and readiness stays "not ready" until the dependencies are
  reachable.
- **Dependency lost after boot**: liveness stays "ok" and readiness turns 503. The process
  does not exit.
- **Engine setting names the polling engine while the queue store is down**: readiness does
  not depend on the queue store and reports ready.
- **Termination signal**: the API stops accepting new connections, finishes in-flight
  requests, closes its resources and exits with status 0 within a bounded grace period. The
  worker does the same for its resources.
- **Unhandled rejection or uncaught exception outside a request**: it is logged with full
  detail, and the process exits with a non-zero status after a graceful shutdown attempt.
  The orchestrator restarts it.
- **Port already in use**: the API exits with a clear error instead of hanging.
- **Correlation id with injection content** (newlines, control characters, very long
  strings): it is rejected and replaced (see Story 5, scenario 3).
- **Unsupported HTTP method on an existing path**: it answers with the envelope. Status and
  code follow the "not found" convention unless the plan chooses a dedicated method-not-
  allowed code.
- **Web dashboard while the API is down**: the shell still renders and shows the API as
  unreachable instead of a blank page.

## Requirements *(mandatory)*

### Functional Requirements

**Repository and developer workflow**

- **FR-001**: The repository MUST be a single workspace with these units: business rules
  (`domain`), use cases and ports (`application`), adapters (`infrastructure`), HTTP
  contracts (`contracts`), and three apps: API, worker and web dashboard.
- **FR-002**: A fresh checkout MUST provide working commands to:
  - install dependencies;
  - run all apps in watch mode;
  - run lint, the architecture check and type-check;
  - run tests (all, or by level: unit, contract, integration, e2e);
  - apply database migrations and seed the database.
  Each command MUST succeed on the delivered skeleton.
- **FR-003**: The database migration mechanism MUST be in place with a baseline that
  applies cleanly to an empty database. Seeding MUST succeed and be safe to run repeatedly,
  even though there is no business data yet.
- **FR-004**: Each layer package MUST contain at least one meaningful automated test, and
  the test command MUST run them all. These tests prove the test setup works per layer;
  they are not placeholder assertions.

**Architecture enforcement**

- **FR-005**: An automated architecture check MUST enforce the dependency table in
  Constitution Principle I. For every forbidden direction it MUST fail and report the file,
  the forbidden target and the rule name.
- **FR-006**: The architecture check MUST also fail on circular dependencies.
- **FR-007**: The architecture check MUST be part of the documented quality gate, alongside
  lint, type-check and tests.

**Runtime environment**

- **FR-008**: A single command MUST start six services: relational database, queue store,
  mail catcher, API, worker and web dashboard. Each service MUST have a health check, and
  the API and worker MUST start only after their dependencies are healthy.
- **FR-009**: The database data MUST persist across restarts. The API and worker MUST share
  the configured file directories (read area and upload area) so later file features work
  across both.
- **FR-010**: Switching the scheduling engine MUST require changing exactly one setting. No
  other setting or file needs to change.
- **FR-011**: The mail catcher's inbox MUST be reachable from the developer's browser. No
  service in the development stack may be able to deliver mail to real recipients.

**Configuration**

- **FR-012**: The API and worker MUST validate their configuration at startup, before
  accepting traffic or work. If any setting is missing or invalid, they MUST exit with a
  non-zero status and print one message that lists every problem.
- **FR-013**: Validation error output MUST NOT include the values of secret settings.
- **FR-014**: Optional settings MUST fall back to documented defaults. An example
  environment file MUST document every setting the services read: name, meaning, default.
- **FR-015**: Application code outside the composition roots MUST receive configuration
  through injected values, never by reading the process environment directly.

**Health and readiness**

- **FR-016**: The API MUST expose a liveness endpoint. It answers success (`{status: "ok"}`)
  whenever the process can serve HTTP and never contacts a dependency.
- **FR-017**: The API MUST expose a readiness endpoint. It reports "ready" with per-check
  results only when the database and the selected engine's backing store are reachable.
  For the queue-based engine the backing store is the queue store; for the polling engine
  it is the database itself. The report MUST name the selected engine.
- **FR-018**: Each readiness check MUST time out after a bounded period (default 2 seconds
  per check) and report the dependency as "down". Readiness MUST recover without a restart
  once the dependency is back.
- **FR-019**: When not ready, the readiness endpoint MUST answer 503 with the standard error
  envelope:
  - `code`: `SERVICE_UNAVAILABLE`;
  - `message`: generic, stating that the service is not ready;
  - `details`: one entry per failing check, with `path` set to `checks.<name>` (for example
    `checks.database`, `checks.engine`) and `message` set to `down`. The engine entry's
    message also names the selected engine.
  Checks that pass are not listed in the 503 body. The 200 body (`{status, checks}`) is
  unchanged.
- **FR-020**: Liveness and readiness MUST sit outside the API's business path prefix and
  MUST appear in the API documentation page.

**Correlation and logging**

- **FR-021**: Every API request MUST be bound to a correlation id. The API reuses the
  incoming id if it is well-formed (at most 128 characters; letters, digits, `-`, `_`, `.`
  only) or generates a new unique id. The id MUST be returned in a response header on every
  response, success or error.
- **FR-022**: Every log record written while handling a request MUST include that request's
  correlation id, without callers passing it explicitly.
- **FR-023**: All services MUST write logs as one structured record per line. Each record
  has at least: timestamp (UTC), level, service name, correlation id (when in a unit of
  work), event name and message.
- **FR-024**: The API MUST write exactly one completion record per request, with method,
  path, status code, duration and correlation id.
- **FR-025**: The worker MUST provide the same mechanism: running a unit of work under a
  given correlation id, so all logs inside it carry that id. It MUST log its startup,
  ready and shutdown events through it.
- **FR-026**: Logs MUST redact authorization headers, cookies and passwords embedded in
  connection strings.
- **FR-027**: The log level MUST be configurable.

**Errors**

- **FR-028**: Every API error response MUST use one envelope with these fields:
  - `code`: a stable, upper-snake-case identifier;
  - `message`: human-readable text;
  - `details`: optional, a list of `{path, message}` entries;
  - `correlationId`.
- **FR-029**: The foundation MUST define and map these codes:
  - `VALIDATION_ERROR` (400): malformed or invalid input;
  - `NOT_FOUND` (404): unknown route;
  - `PAYLOAD_TOO_LARGE` (413): body over the limit;
  - `SERVICE_UNAVAILABLE` (503);
  - `INTERNAL_ERROR` (500): anything unexpected.
  Business-rule errors raised by inner layers MUST map to the envelope through one central
  mechanism, so later features only add code→status entries.
- **FR-030**: Unexpected errors MUST be logged with the full detail and correlation id. The
  response MUST contain only a generic message. No error raised while handling a request
  may terminate the process.
- **FR-031**: The API and worker MUST shut down gracefully on a termination signal:
  - stop taking new work;
  - finish in-flight requests within a configurable grace period (default 10 seconds);
  - close their connections;
  - exit with status 0.

**Web dashboard shell**

- **FR-032**: The web dashboard MUST serve an application shell: layout, navigation
  placeholder, and an indicator of API readiness. It MUST be built with the agreed
  frontend structure, with HTTP only through the services layer. All API calls MUST send a
  correlation id and turn error envelopes into one client-side error type.

**Documentation**

- **FR-033**: The README MUST explain:
  - prerequisites;
  - full-stack start;
  - infra-only start with apps in watch mode;
  - switching engine;
  - running each quality gate;
  - the dev URLs (API, API docs, web, mail catcher inbox).

### Key Entities *(include if feature involves data)*

- **Configuration**: the validated set of settings a service runs with. Each setting has a
  name, a type and range, required/optional status, a default when optional, and whether it
  is secret. Once validated it does not change during the process lifetime.
- **Correlation Context**: the id bound to one unit of work (an HTTP request now; a run
  attempt later). It is reachable implicitly by any code running within that unit of work.
- **Error Envelope**: the single shape of every API error: code, message, optional details
  (`path` + `message` entries) and correlation id.
- **Health Report**: liveness status; or readiness status plus the result of each dependency
  check (`ok`/`down`) and the selected engine's name.
- **Log Record**: one structured event: timestamp, level, service, correlation id, event
  name, message and contextual fields.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A developer new to the project goes from a clean checkout to a fully healthy
  six-service stack in under 10 minutes, excluding image and package download time, using
  only the README.
- **SC-002**: The architecture check detects 100% of the forbidden dependency directions in
  the constitution's dependency table. Each direction is demonstrated by a sample violation
  that makes the check fail.
- **SC-003**: 100% of API responses carry a correlation id header. 100% of API error
  responses match the error envelope, with the body id equal to the header id.
- **SC-004**: When a dependency becomes unavailable, readiness reports "not ready" within
  5 seconds. When it returns, readiness reports "ready" within 5 seconds, with no restart.
- **SC-005**: Liveness answers within 1 second at any time, including while every
  dependency is down.
- **SC-006**: A service started with invalid configuration exits within 5 seconds and names
  every invalid setting in one message. No secret value appears in the output.
- **SC-007**: After an unexpected error while handling a request, the very next request
  succeeds. Zero process crashes result from request-level errors in the automated test
  suite.
- **SC-008**: Filtering the logs by one correlation id returns all records for that request
  and no records from other requests.
- **SC-009**: The full quality gate (lint, architecture check, type-check, all tests) passes
  on the delivered skeleton.

## Assumptions

- **Fixed stack**: the tools are fixed by the constitution's Technology and Operational
  Constraints. The spec uses role names (relational database, queue store, mail catcher)
  where the user's description named PostgreSQL, Redis and Mailpit.
- **No business features**: no schedules, runs, task types, scheduling engines, files or
  email sending are implemented. The engine setting is validated and reported by readiness,
  but no engine consumes work yet (feature 003).
- **Readiness per engine**: "engine health" in this feature means the reachability of the
  selected engine's backing store. A full engine health check arrives with the engines in
  feature 003.
- **Worker scope**: the worker starts, validates configuration, connects to its
  dependencies, logs lifecycle events and shuts down gracefully. It has no HTTP endpoint.
  Its container health check uses a lightweight signal chosen in the plan. Carrying a
  correlation id from the API to the worker is set up as a mechanism now and exercised end
  to end in feature 003.
- **Dashboard scope**: the web dashboard is a shell only (layout + API readiness indicator).
  Feature screens arrive in feature 005.
- **Reference doc updates**: two changes to `docs/api-contract.md` are needed, and the plan
  MUST make them:
  - add `NOT_FOUND` (404 for unknown routes), which is not in its error table;
  - change the 503 readiness body to the envelope shape (FR-019).
- **Body size limit**: the default request body limit is 1 MB for JSON. Upload limits
  arrive with the file features.
- **Correlation id format**: generated ids are UUIDs. Incoming ids follow the format rule in
  FR-021.
- **Defaults**: default values follow `docs/architecture.md` §8 (port 3000, engine
  `bullmq`, log level `info`, CORS origin of the dev web app).
- **Authentication**: no authentication or authorization is in scope for this feature or
  the project brief. The API is for internal use.
- **Timezone**: all timestamps in logs and responses are UTC.
