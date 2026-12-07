# TaskScheduler

A full-stack application for **creating, scheduling and monitoring automated tasks**. Tasks run once at a given time or repeatedly on a cron schedule. A worker executes them on time with timeout and retry, records every attempt, and guarantees the same work is never executed twice. A web dashboard lets you create, inspect, cancel and pause tasks.

> **Status:** in development, built feature by feature with GitHub Spec Kit. See [Roadmap](#roadmap).

### Features

- **One-off or recurring tasks** — run at a specific time, or on a cron expression with timezone support
- **Four task types**
  - `FILE_READ` — read a file and store its metadata and a preview
  - `FILE_IMPORT` — upload several files (CSV/JSON), parse them, and report successes and failures per file
  - `FORM_FILL` — fill a JSON template from form data, with typed and required fields
  - `EMAIL` — send scheduled emails with subject, body and recipients
- **Push endpoint** — external systems push tasks in, with an **idempotency key** so retries never create duplicates
- **Reliable execution** — exponential-backoff retry, per-task timeout, stalled-run recovery, misfire handling after downtime, graceful shutdown
- **Full status tracking** — `pending` → `running` → `success` / `failed`, with `retrying` and `cancelled`; actual start time and delay recorded for every attempt
- **Cancel, pause and resume** tasks that have not run yet
- **Two interchangeable scheduling engines** — BullMQ (Redis) or a self-built PostgreSQL-polling engine, switched with one environment variable
- **Traceable** — a correlation id follows each request from the API through the worker, in structured JSON logs
- **Web dashboard** — task list with filters, run history with attempts, a create form that adapts to the task type, and a push simulator to demonstrate idempotency

### Architecture

The backend follows **Clean Architecture**: each layer is its own package, and dependencies point inward only. The build enforces this rule.

```mermaid
flowchart LR
  web[Web dashboard] -- REST --> api[API · NestJS]
  ext[External system] -- push --> api
  api --> pg[(PostgreSQL<br/>source of truth)]
  api -- schedule --> port{{SchedulerPort}}
  port -. bullmq .-> redis[(Redis)]
  port -. db .-> pg
  port -- due run --> worker[Worker]
  worker --> pg
  worker --> out[Files · SMTP]
```

| Layer | Package | Responsibility |
|---|---|---|
| Domain | `packages/domain` | Entities, state machines, retry policy — pure TypeScript |
| Application | `packages/application` | Use cases, ports (interfaces), task executors |
| Infrastructure | `packages/infrastructure` | Prisma, BullMQ, DB poller, Nodemailer, file system, logger |
| Contracts | `packages/contracts` | zod schemas for the HTTP API, shared with the web app |
| Apps | `apps/api`, `apps/worker`, `apps/web` | HTTP layer, worker process, dashboard |

Key design choices:
- **PostgreSQL is the source of truth.** Engines only deliver "this run is due", so switching engines or restarting never loses work.
- **No duplicate execution.** A run starts only through a conditional database update. Even if a run is delivered twice, it executes once.

Details: [`docs/architecture.md`](docs/architecture.md).

### Tech stack

| Area | Technology |
|---|---|
| Backend | Node.js 22, TypeScript, NestJS, Prisma, PostgreSQL |
| Scheduling | BullMQ + Redis, or self-built DB polling |
| Frontend | Vite, React, shadcn/ui, Tailwind CSS, TanStack Query & Table, React Hook Form, zod |
| Logging / email | Pino, Nodemailer, Mailpit (dev) |
| Testing | Vitest, Supertest, Testcontainers |
| Tooling | pnpm workspaces, Docker Compose, dependency-cruiser, GitHub Spec Kit |

### Getting started

**Prerequisites:** Docker + Docker Compose. For local development without Docker: Node.js 22 with pnpm via Corepack (`corepack enable`).

Configuration lives in `.env` (never committed). Start from the template; every variable is documented there:

```bash
git clone <repo-url> schedule-task-app
cd schedule-task-app
cp .env.example .env
```

Run the whole stack (PostgreSQL, Redis, Mailpit, API, worker, web — all with health checks):

```bash
docker compose up --build
```

To use the self-built engine instead of BullMQ, change one setting:

```bash
SCHEDULER_ENGINE=db docker compose up --build
```

| Service | URL |
|---|---|
| Web dashboard | http://localhost:5173 |
| API | http://localhost:3000 |
| Swagger UI | http://localhost:3000/docs |
| Liveness / readiness | http://localhost:3000/health · http://localhost:3000/ready |
| Mailpit (captured emails) | http://localhost:8025 |

Local development (infrastructure in Docker, apps in watch mode on your machine):

```bash
corepack enable
pnpm install
docker compose up -d postgres redis mailpit   # infrastructure only
pnpm db:migrate && pnpm db:seed
pnpm dev                                      # api + worker restart on change; web hot-reloads
```

A service started with invalid configuration exits with code 78 and lists every bad variable, without printing any secret value.

### Testing

```bash
pnpm test               # everything
pnpm test:unit          # domain + use cases
pnpm test:contract      # port contract suites (both engines)
pnpm test:integration   # real Postgres / Redis / Mailpit via Testcontainers
pnpm test:e2e           # HTTP flows
pnpm lint:arch          # Clean Architecture dependency rule
```

`test`, `test:integration` and `test:e2e` need Docker running (Testcontainers).

**Quality gate** — what must pass before a change is done:

```bash
pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test
```

Other commands: `pnpm build` (build every package and app), `pnpm format` (Prettier write), `pnpm db:generate` (Prisma client), `pnpm db:migrate:dev` (author a new migration).

### API overview

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/schedules` | Create a task |
| POST | `/api/schedules/push` | Push a task from an external system (idempotent) |
| GET | `/api/schedules` | List tasks |
| GET | `/api/schedules/:id` | Task detail |
| GET | `/api/schedules/:id/runs` | Run history with attempts |
| PATCH | `/api/schedules/:id/cancel` · `/pause` · `/resume` | Lifecycle actions |
| POST | `/api/files` | Upload files for import |
| GET | `/api/cron-preview?cronExpr=&timezone=&count=` | Describe a cron rule and list its next fire times |
| GET | `/health` · `/ready` | Liveness and readiness |

Full contract, payloads and error codes: [`docs/api-contract.md`](docs/api-contract.md).

### Schedules API

Feature `002` adds the schedule endpoints above; feature `004` adds `/api/files` (see [Task types](#task-types)). Runs are stored as `pending` and handed to the scheduler; the worker executes them when they are due (see [Execution and engines](#execution-and-engines)).

**Create** a one-off task (answers `201 Created` with the schedule summary, including `nextRunAt`):

```bash
curl -X POST http://localhost:3000/api/schedules -H 'Content-Type: application/json' -d '{
  "type": "EMAIL",
  "payload": { "to": ["ops@example.test"], "subject": "Daily report", "body": "<p>Report</p>", "isHtml": true },
  "scheduleAt": "2026-12-31T01:00:00Z"
}'
```

Or a recurring one: send `"cronExpr": "0 8 * * 1-5"` (standard 5 fields) instead of `scheduleAt`, with an optional IANA `"timezone"` (default `DEFAULT_TIMEZONE`). Give exactly one of the two. Optional overrides: `maxAttempts` (1–10) and `timeoutMs` (1000–300000); omitted values are resolved from the configured defaults and stored.

**Push** from an external system. `idempotencyKey` and `source` are required. The first push answers `202 Accepted`:

```bash
curl -X POST http://localhost:3000/api/schedules/push -H 'Content-Type: application/json' -d '{
  "idempotencyKey": "erp-invoice-42", "source": "erp",
  "type": "FILE_READ", "payload": { "path": "reports/2026-12.csv" },
  "scheduleAt": "2026-12-31T01:00:00Z"
}'
```

**Idempotency rules**
- A key belongs to one schedule for good, across both entry points. On create, the key goes in the optional `Idempotency-Key` header.
- The request is fingerprinted: SHA-256 of the body as sent (without `idempotencyKey`), with JSON object keys sorted, so field order does not matter. Omitting an optional field and sending its default are *different* requests.
- **Same key, same content** → `200 OK` with `Idempotent-Replayed: true` and the schedule in its *current* state. Nothing is created, even if the original time has passed or the schedule was cancelled.
- **Same key, different content** (payload, timing, type, overrides or source) → `409 IDEMPOTENCY_KEY_CONFLICT`; the original is unchanged.
- Concurrent duplicates are safe: the database's unique key decides, and every loser is answered as a replay or a conflict.

**Validation**: payloads are checked per task type, and every violation is reported at once with its field path (`400 VALIDATION_ERROR`). Other refusals: `UNSUPPORTED_TASK_TYPE`, `INVALID_CRON_EXPRESSION` (unparseable or never fires, e.g. `0 0 30 2 *`), `SCHEDULE_IN_PAST`. File paths must be relative to the read area: absolute paths, drive or UNC prefixes and `..` are refused. Rules: [`specs/002-schedule-api/contracts/task-payloads.md`](specs/002-schedule-api/contracts/task-payloads.md).

**Pause, resume, cancel** (`PATCH /api/schedules/:id/{pause|resume|cancel}`)
- **Pause** (`active` only): the upcoming run is held unchanged and withdrawn from the scheduler; `nextRunAt` shows `null`.
- **Resume** (`paused` only): a held run still ahead is handed off again at its time. A late one-off run is due immediately. A late recurring run is cancelled with reason `PAUSED`, and the next occurrence is created, so a long pause never leaves a backlog.
- **Cancel** (`active` or `paused`): pending and retrying runs become `cancelled` (`USER_CANCELLED`); a running run finishes.
- Any other combination answers `409 INVALID_STATE_TRANSITION`, naming the current status and the action, and changes nothing. Concurrent commands never overwrite each other.

**Listing**: `GET /api/schedules?status=&type=&source=&lastRunStatus=&sort=&page=&pageSize=`. `sort` is `createdAt`, `-createdAt` (default), `nextRunAt` or `-nextRunAt`; schedules without a next run come last. `pageSize` is at most 100, and `total` counts every match.

**Cron preview** (feature `005`): `GET /api/cron-preview` describes a rule in plain words and lists its next fire times, using the same calculation as create. The first occurrence equals the `nextRunAt` a create at that moment would get. `timezone` defaults to `DEFAULT_TIMEZONE`, and `count` is 1–10 (default 5). It refuses exactly what create refuses: `INVALID_CRON_EXPRESSION`, or `VALIDATION_ERROR` for a field count other than 5 or an unknown zone. Answers are `Cache-Control: no-store`.

```bash
curl 'http://localhost:3000/api/cron-preview?cronExpr=0%208%20*%20*%201-5&timezone=Asia/Ho_Chi_Minh&count=3'
# {"cronExpr":"0 8 * * 1-5","timezone":"Asia/Ho_Chi_Minh","description":"At 08:00, Monday through Friday",
#  "occurrences":["…T01:00:00.000Z","…","…"]}
```

**Configuration** (all optional, see `.env.example`): `DEFAULT_TIMEZONE` (`Asia/Ho_Chi_Minh`), `RETRY_MAX_ATTEMPTS` (3), `TIMEOUT_FILE_READ_MS` (10000), `TIMEOUT_FILE_IMPORT_MS` (60000), `TIMEOUT_FORM_FILL_MS` (5000), `TIMEOUT_EMAIL_MS` (15000), `MAX_IMPORT_FILES` (20).

<a id="execution-and-engines"></a>

### Execution and engines

Feature `003` adds the worker's execution path. PostgreSQL stays the source of truth: an engine only delivers "run R, attempt N, is due". The worker then claims the run, executes it under the schedule's timeout and records each attempt. Retries use backoff, recurring schedules plan their next occurrence, and lost work is recovered.

**Choosing an engine**: `SCHEDULER_ENGINE` selects the engine for both the api (producer) and the worker (consumer). Set the same value for both.

| | `bullmq` (default) | `db` |
|---|---|---|
| Backing store | Redis (`REDIS_URL` required) | PostgreSQL only, table `scheduler_jobs` |
| How due work is found | BullMQ delayed jobs (`task-runs` queue, job id `<runId>-a<attempt>`) | polling every `DB_POLL_INTERVAL_MS`, rows claimed with `FOR UPDATE SKIP LOCKED` and a lease of `DB_LEASE_MS` |
| Typical start delay | tens of ms | up to one poll interval |
| `/ready` `engine` check | Redis `PING` on the engine's connection | `SELECT 1` |

Both engines pass the same contract suite. Redelivery is safe either way, because an attempt is claimed in PostgreSQL under a version guard and runs at most once.

**Switching engines safely**: stop the worker (and the api), change `SCHEDULER_ENGINE`, then start them again:

```bash
docker compose stop api worker
SCHEDULER_ENGINE=db docker compose up -d api worker
```

The worker's startup resync hands off every open run of an active schedule due within the lookahead to the new engine. It also re-plans recurring schedules that lost their pending run. Deliveries left in the old engine are never consumed, so nothing runs twice.

**Recovery**: every `RESYNC_INTERVAL_MS` the worker also:
- hands off again open runs due within `2 × RESYNC_INTERVAL_MS` (a hand-off the api could not make is picked up here);
- ends as `stalled` (`RUN_STALLED`, retryable) any attempt still running past its timeout plus `STALL_GRACE_MS`, because its worker was lost.

Several workers can run side by side; each run is still executed once.

**Worker settings** (all optional, see `.env.example`):

| Variable | Default | Meaning |
|---|---|---|
| `WORKER_CONCURRENCY` | `5` | attempts in flight per worker (1–100) |
| `RETRY_BASE_DELAY_MS` / `RETRY_MAX_DELAY_MS` | `2000` / `60000` | equal-jitter exponential backoff between attempts |
| `STALL_GRACE_MS` | `30000` | extra time past a schedule's timeout before an attempt counts as stalled |
| `RESYNC_INTERVAL_MS` | `60000` | period of resync and stalled-run recovery |
| `MISFIRE_POLICY` / `MISFIRE_THRESHOLD_MS` | `fire_once` / `60000` | a recurring occurrence later than the threshold runs once (`fire_once`) or is skipped (`skip`) |
| `DB_POLL_INTERVAL_MS` / `DB_LEASE_MS` | `1000` / `60000` | `db` engine only; validated for both values so one `.env` serves both |
| `SHUTDOWN_GRACE_MS` | `30000` | on SIGTERM, how long in-flight attempts may finish before the worker exits |

**Testing the engines**:

```bash
pnpm vitest run --project integration packages/infrastructure/src/scheduling   # contract suite + timing, per engine
pnpm vitest run --project e2e apps/worker/test                                  # execution flows, recovery, outages, per engine
```

The engine contract suite (`describeSchedulerEngineContract`) runs against both `BullMqScheduler` and `DbPollingScheduler`. The worker e2e tests run every flow once per engine.

**Executors**: each task type has its real handler (feature `004`), plugged into the same execution path. A handler only reads the payload, the file areas and the mail server. It records counts and sizes in its logs, never file content, form values, addresses or bodies.

<a id="task-types"></a>

### Task types

Every successful run stores its `result` (JSON, at most 64 KB), returned by `GET /api/schedules/:id/runs` as `items[].result`. A failed attempt stores a run-level error code (see [Run errors](#run-errors)). Payload rules: [`specs/002-schedule-api/contracts/task-payloads.md`](specs/002-schedule-api/contracts/task-payloads.md); result shapes: [`specs/004-task-handlers/contracts/task-results.md`](specs/004-task-handlers/contracts/task-results.md) and the `*Result` components in Swagger.

| Type | Payload | Result | Typical errors |
|---|---|---|---|
| `FILE_READ` | `path` (relative to the read area), `encoding` (`utf8` · `utf16le` · `latin1` · `ascii`, default `utf8`), `previewChars` (1–2000, default 500) | `{ path, sizeBytes, mimeType, lineCount, sha256, preview }` | `FILE_NOT_FOUND`, `FILE_ACCESS_DENIED` |
| `FILE_IMPORT` | `files`: 1 to `MAX_IMPORT_FILES` entries, each `{ "fileRef": "upl_…" }` (an upload) or `{ "path": "…" }` (the read area); `format` (`csv` · `json` · `auto`, default `auto`); optional `dataset` label | `{ total, succeeded, failed, rowsImported, files: [{ ref, status: "imported", rows } \| { ref, status: "failed", error: { code, message } }] }` | per file: `FILE_NOT_FOUND`, `FILE_TOO_LARGE`, `PARSE_ERROR`; the run fails only when every file fails |
| `FORM_FILL` | `template: { fields: [{ key, type, required, default? }], output }` with `{{key}}` placeholders, and `data` | `{ output }`: the template with every placeholder filled; a placeholder that is a whole string keeps its value's type | `TEMPLATE_FIELD_MISSING`, `TEMPLATE_FIELD_INVALID` |
| `EMAIL` | `to` (1–50), optional `cc` / `bcc` (≤ 50 each), `subject`, `body`, `isHtml` (default `false`) | `{ messageId, accepted, rejected }` | `MAIL_SEND_FAILED` (retried), `MAIL_REJECTED` |

**File import**: each file is parsed on its own, in payload order. CSV needs a header row; every data row becomes an object keyed by the header. JSON must be an array of objects. With `auto`, `.csv` and `.json` files go by their extension; any other file is JSON when its first non-blank character is `[`, CSV otherwise. The rows of every imported file are stored together in `imported_records` (run, attempt, source file, row number, dataset, data). A failed file stores none. A retried run keeps exactly one copy of each row, from the attempt that succeeded.

**Uploads** (`POST /api/files`, multipart, field `files`): upload first, then reference the files from a `FILE_IMPORT`.

```bash
curl -F files=@samples/files/customers.csv -F files=@samples/files/orders.json http://localhost:3000/api/files
# 201 { "files": [{ "fileRef": "upl_…", "originalName": "customers.csv", "sizeBytes": 62, "mimeType": "text/csv" }, …] }
```

- 1 to `MAX_IMPORT_FILES` files (default 20), each at most `MAX_UPLOAD_MB` MiB (default 10), with the extension `.csv`, `.json` or `.txt`. A declared content type must be empty, `application/octet-stream` or match the extension.
- All or nothing: any refused file refuses the whole request, and nothing is stored. Over the size limit → `413 PAYLOAD_TOO_LARGE`; a wrong extension or contradicting type → `415 UNSUPPORTED_FILE_TYPE` (`details` name the file as `files[i]`); no files, too many, or a file under another field → `400 VALIDATION_ERROR`. Messages never echo a file name or content.
- A file is stored under its reference (`<UPLOADS_DIR>/upl_…`), read-only, and can be imported any number of times. The original name is only echoed.
- multer writes incoming parts to `<UPLOADS_DIR>/.incoming` first. They are removed on success and on every refusal. A file left there by a crash is not swept; retention is out of scope, so delete such files by hand if needed.

<a id="run-errors"></a>

**Run errors** (`lastError.code`, `attempts[].errorCode`): a permanent error fails the run at once; a retryable one schedules another attempt while attempts remain.

| Code | Retryable | Meaning |
|---|---|---|
| `FILE_NOT_FOUND` | no | the path or upload reference names no regular file |
| `FILE_ACCESS_DENIED` | no | outside its area (links included), or no permission |
| `FILE_TOO_LARGE` | no | a file imported by path is over `MAX_UPLOAD_MB` |
| `PARSE_ERROR` | no | not valid CSV or JSON, empty, or not UTF-8; the message names the first bad row |
| `TEMPLATE_FIELD_MISSING` / `TEMPLATE_FIELD_INVALID` | no | a required value is missing, or a value does not match its field type |
| `MAIL_SEND_FAILED` | yes | the mail server is unreachable or refused temporarily |
| `MAIL_REJECTED` | no | the mail server refused the message or every recipient for good |
| `EXECUTOR_ERROR` | yes (no for a result over 64 KB) | an unexpected failure; see the worker logs |
| `TASK_TIMEOUT` | yes | the attempt exceeded the schedule's `timeoutMs` |
| `RUN_STALLED` | yes | the worker was lost mid-attempt |

**File areas and mail** (see `.env.example`):

| Setting | Compose | `pnpm dev` |
|---|---|---|
| `FILES_BASE_DIR` — read area for `FILE_READ` and path imports (worker, read-only) | `./samples/files` mounted at `/data/files:ro` | the absolute path of `<repo>/samples/files` |
| `UPLOADS_DIR` — upload area (api writes, worker reads) | the `uploads` volume at `/data/uploads`, shared by api and worker | an absolute path such as `<repo>/.data/uploads` (git-ignored); create it first |
| `MAX_UPLOAD_MB` | `10` | `10` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_FROM` | `mailpit` / `1025` / `scheduler@local.test` | `localhost` / `1025` |

Both directories must exist at startup (the api also needs write access to `UPLOADS_DIR`). Otherwise the service exits with code 78. Paths are resolved inside their area only: absolute paths, `..` and links out of the area are refused. The containers run as uid 1000 (`node`), so a bind-mounted upload directory must be writable by that uid; the named `uploads` volume needs nothing.

[`samples/files`](samples/files/) is the sample read area: `hello.txt`, `latin1.txt`, `nested/notes.txt` for `FILE_READ`, and `customers.csv`, `orders.json`, `broken.csv` for imports and uploads.

**Mail**: outside production, `SMTP_HOST` must be local (`localhost`, `127.0.0.1`, `::1` or `mailpit`), so no real mail is ever sent. Every message lands in Mailpit: open http://localhost:8025 to read it.

<a id="dashboard"></a>

### Dashboard

The web dashboard (`apps/web`, http://localhost:5173 in dev and in compose) talks to the API only over HTTP. It has four screens:
- **Schedules** (`/schedules`): the start screen. Filter by status, type, last run and source, sort, and page through the results; the filters live in the address, so a view can be shared.
- **Schedule detail** (`/schedules/:id`): definition, payload, the cron rule in plain words, next run, and the run history with every attempt (lag, outcome, error, correlation id) and each result. Pause, Resume and Cancel (with a confirmation) are offered only where the current status allows them.
- **Create** (`/schedules/new`): a form that adapts to the task type. It covers uploads for imports, generated data inputs for form fill, and Once or Recurring timing with a live preview of the next 5 fire times. The form validates with the same contracts schemas as the API. Each form sends its own idempotency key, so a double click or a resend after a network error never creates two schedules.
- **Push simulator** (`/push-simulator`): sends one prefilled push (an email to `demo@example.test`, captured by Mailpit) 1–20 times with one key, either one after another or all at once. Each answer is shown in sending order, with a verdict such as "Idempotency held: one schedule for this key". Change the subject and send again with the same key: every answer is a conflict. "New key" starts over.

**Layout**: every screen sits beside a left sidebar that groups the screens and shows whether the API is ready; on narrow screens (below 768 px) the sidebar becomes an overlay opened from the menu button. The theme is light, with status shown as text and an icon, never colour alone. Technical fields (rule, timezone, max attempts, timeout, idempotency key, source) have a "?" button that explains them in plain words, and the create form restates what will be created in a summary next to the submit button.

**Refreshing**: the list and the detail screen poll every 3 seconds only while work is in progress, meaning a run is running or a pending run is due. Otherwise they wake once, just after the next due time, and then stop. Polling pauses while the tab is hidden. The list also has a Refresh button.

Schedule content is always rendered as text: an HTML email body shows as its source, and nothing from a payload or result is ever interpreted as markup.

### API collection

A [Bruno](https://www.usebruno.com/) collection in [`api-collection/`](api-collection/) covers every endpoint. In Bruno, choose **Open Collection**, select the `api-collection` folder, then pick the **local** environment (`baseUrl: http://localhost:3000`). Each request asserts its status code and the `X-Correlation-Id` response header.

For imports, run **files / Upload files** first: it keeps the two references as `fileRef1` and `fileRef2` for **schedules / Import uploaded files**. **errors / Upload error: file too large** needs a generated file (not committed); its docs give the one-line command.

### Project structure

```
packages/   domain · application · infrastructure · contracts
apps/       api · worker · web
tooling/    architecture-rule fixtures and tests
api-collection/  Bruno API collection
specs/      Spec Kit feature specs
docs/       requirements, architecture, API contract, Spec Kit prompts
```

<a id="roadmap"></a>

### Roadmap

- [x] `001` Foundation — monorepo, Docker, logging, error handling, health checks
- [x] `002` Schedule API — create, push, list, detail, cancel/pause/resume, idempotency
- [x] `003` Scheduler engine — both engines, retry, timeout, cron, recovery
- [x] `004` Task handlers — file read, file import, form fill, email
- [ ] `005` Web dashboard
- [ ] `006` Deliverables — API collection, test report, architecture summary

### Development workflow

Features are built with [GitHub Spec Kit](https://github.com/github/spec-kit) (spec-driven development): constitution → specify → plan → tasks → analyze → implement → converge. Guidance for AI-assisted development lives in [`CLAUDE.md`](CLAUDE.md).