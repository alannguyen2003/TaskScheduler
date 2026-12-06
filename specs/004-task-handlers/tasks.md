---

description: "Task list for feature 004: Task Handlers"
---

# Tasks: Task Handlers

**Input**: Design documents from `specs/004-task-handlers/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: required. Constitution V and FR-037–FR-041 require:
- unit tests for each executor and domain rule;
- a contract suite for every port with two implementations;
- integration tests for the file sandbox and Mailpit;
- e2e tests for every task type on both engines.

Within each phase, the test tasks come first and must fail before the matching implementation
task starts.

**Organization**: tasks are grouped by user story (spec.md):
- US1: file read (P1);
- US2: form fill (P2);
- US3: email (P3);
- US4: upload and import (P4).

Each task names its file, and the path shows its layer (`packages/domain`,
`packages/application`, `packages/infrastructure`, `packages/contracts`, or a composition root
in `apps/`), as the workflow gate requires.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (a different file, and no dependency on an unfinished task)
- **[Story]**: the user story the task belongs to (US1–US4)
- ⚠️ **APPROVAL** marks a task that needs the user's yes before it starts. If the answer is
  no, follow the fallback in the task.

## Path conventions

The existing pnpm monorepo: `packages/{domain,application,infrastructure,contracts}/src/…`,
`apps/{api,worker}/src/…`, `apps/{api,worker}/test/…`. The test file suffix selects the Vitest
project: `*.unit.test.ts`, `*.contract.test.ts`, `*.int.test.ts`, or
`apps/*/test/**/*.e2e.test.ts`. Keep integration and e2e work within the 4-file parallelism
cap. Under full-run load, a failure that appears only in the full run usually comes from host
load, not the code.

---

## Phase 1: Setup

**Purpose**: the branch, the spec wording the plan relies on, and the two new dependencies.

- [X] T001 Create and check out the branch `004-task-handlers` from `main`. Confirm that `.specify/feature.json` (if present) points at `specs/004-task-handlers`
- [X] T002 ⚠️ **APPROVAL** (approved and applied 2026-12-05) Apply the two "Open spec wording" items from [research.md](./research.md#open-spec-wording-propose-do-not-change-silently) to `specs/004-task-handlers/spec.md`:
  - FR-030 `messageId` means the message's `Message-ID`;
  - FR-019 and the Edge Cases: a file that is not valid UTF-8 fails with `PARSE_ERROR`.

  Fallback if refused:
  - for FR-030, keep Nodemailer's `info.messageId` and record the wording gap in `research.md` R11;
  - for UTF-8, switch `CsvJsonImportParser` to lenient decoding (U+FFFD) and update research R7 and [contracts/task-results.md](./contracts/task-results.md) before T067.
- [X] T003 Add `csv-parse` `^7` and `nodemailer` `^10` to `dependencies` in `packages/infrastructure/package.json` and run `pnpm install`. If `nodemailer` ships no type declarations, add `@types/nodemailer` to `devDependencies`. Check that `packages/domain/package.json` and `packages/application/package.json` are unchanged (Constitution VIII)

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the error catalogue, payload views, the executor logger, configuration and
directory checks, the shared `FileStore` port and sandbox, the worker wiring skeleton, the e2e
harness option, and the compose layout. Every story uses these.

**⚠️ CRITICAL**: no user-story task can start until this phase is complete and every
001/002/003 test is still green.

### Domain: errors and payload views (`packages/domain`)

- [X] T004 [P] Write failing tests in `packages/domain/src/execution/task-error-catalogue.unit.test.ts`:
  - each FR-005 code maps to its retryable flag;
  - `taskError(code, msg)` sets the flag from the table and clips the message to 500 characters;
  - each message builder (`fileNotFound`, `fileAccessDenied`, `fileTooLarge`, `parseError` with and without a row, `templateFields`, `mailSendFailed`, `mailRejected`, `unexpected`) produces the texts in [data-model.md §1.1](./data-model.md) and takes no value other than refs, keys, row numbers, counts and fixed reasons
- [X] T005 [P] Write failing tests in `packages/domain/src/schedules/payloads/views.unit.test.ts`. For each of `fileReadView`, `fileImportView`, `formFillView` and `emailView`, check:
  - a stored payload with every default applied;
  - a payload with defaults missing, which get the [data-model.md §1.2](./data-model.md) defaults;
  - `fileImportView` maps `{ fileRef }` and `{ path }` entries to `kind: "upload"` and `kind: "path"`;
  - `hasDefault` reflects the presence of the `default` key, including `default: null`;
  - a payload of another type throws `TypeError`
- [X] T006 Implement `packages/domain/src/execution/task-error-catalogue.ts` (`TASK_ERROR_CODES`, `taskError`, message builders), keeping 003's `RUN_ERROR_CODES` and `TaskError` in `packages/domain/src/execution/task-error.ts` unchanged. Make T004 pass
- [X] T007 Implement `packages/domain/src/schedules/payloads/views.ts` and make T005 pass. Export the T006 and T007 items from `packages/domain/src/index.ts`

### Application: executor context logger (`packages/application`)

- [X] T008 Write failing tests:
  - in `packages/application/src/use-cases/execution/run-executor-with-timeout.unit.test.ts`, the executor receives `ctx.logger`, the same logger passed in the input;
  - in `packages/application/src/use-cases/execution/execute-run.unit.test.ts`, a `ScriptedExecutor` call records a `ctx.logger` whose records carry `scheduleId`, `runId`, `attempt`, `engine`, `originCorrelationId` and `deliveryCorrelationId` (use `InMemoryLogger`).

  Add the `logger` field to what `ScriptedExecutor` records in `packages/application/src/testing/scripted-executor.ts`
- [X] T009 Add `readonly logger: Logger` to `ExecutionContext` in `packages/application/src/ports/task-executor.ts`. Then:
  - pass it through `RunExecutorInput` in `packages/application/src/use-cases/execution/run-executor-with-timeout.ts`;
  - build it in `packages/application/src/use-cases/execution/execute-run.ts` as `this.deps.logger.child(fields)` (research R4);
  - update `context()` in `packages/application/src/testing/task-executor.contract.ts` to pass an `InMemoryLogger`;
  - update the doc comment of `packages/application/src/execution/stub-task-executor.ts` to "test and reference stand-in; not wired in production since 004" (research R16).

  Make T008 pass with every 003 test still green

### Configuration and startup checks (`packages/infrastructure`, composition roots)

- [X] T010 [P] Write failing tests in `packages/infrastructure/src/config/load-config.unit.test.ts` for the six variables in [contracts/configuration.md](./contracts/configuration.md):
  - defaults, and the services each applies to (api: `UPLOADS_DIR`, `MAX_UPLOAD_MB`; worker: all six);
  - a relative path is refused with `must be an absolute path`;
  - `MAX_UPLOAD_MB` bounds 1–100;
  - `SMTP_PORT` bounds;
  - `SMTP_FROM` must be an email;
  - the FR-032 guard: `SMTP_HOST=smtp.example.com` is refused unless `NODE_ENV=production`, and `localhost`, `127.0.0.1`, `::1` and `mailpit` are accepted in every environment;
  - no reason text echoes the value
- [X] T011 Add the variables and the SMTP host guard to `packages/infrastructure/src/config/schema.ts`, extending `ApiConfig` and `WorkerConfig`. Add them to `.env.example`, with comments in the style of 003, including the local-dev hint for absolute paths (research R14). Add `/.data/` to `.gitignore`. Make T010 and `packages/infrastructure/src/config/env-example.unit.test.ts` pass
- [X] T012 [P] Write failing tests in `packages/infrastructure/src/files/check-directories.unit.test.ts`, against a temp dir:
  - an existing directory passes;
  - a missing directory gives `directory does not exist`;
  - a file instead of a directory gives `directory does not exist`;
  - with `writable: true`, a read-only directory gives `directory is not writable` (skip on Windows);
  - the result lists every failing variable, not only the first
- [X] T013 Implement `packages/infrastructure/src/files/check-directories.ts` (`checkDirectories(entries: { variable, path, writable? }[]) → ConfigIssue[]`, so the issues go through the existing `ConfigError` formatting) and make T012 pass. Export it from `packages/infrastructure/src/index.ts`
- [X] T014 Wire the directory checks after config loading, failing with exit 78 and the message `Invalid configuration: <VAR>: <reason>` through the existing load-or-exit path:
  - api: `UPLOADS_DIR`, writable, in `apps/api/src/check-config.ts` and `apps/api/src/start-api.ts`. The api also creates `<UPLOADS_DIR>/.incoming` at startup;
  - worker: `FILES_BASE_DIR` and `UPLOADS_DIR` in `apps/worker/src/main.ts`.

  Extend `apps/api/test/config.e2e.test.ts` and `apps/worker/test/config.e2e.test.ts` with a missing-directory case, and point their existing valid-config fixtures at temp directories

### Shared file access: `FileStore` (application port, infrastructure sandbox)

- [X] T015 Declare `packages/application/src/ports/file-store.ts` exactly as in [contracts/ports.md](./contracts/ports.md#filestore-read-side-portsfile-storets): `FileArea`, `FileLocation`, `FileStoreError(reason)`, `FileSummary`, `FileStore` (`summarize`, `readBytes`), plus the `FILE_STORE` token. Export it from `packages/application/src/index.ts`
- [X] T016 [P] Write the suite `describeFileStoreContract(t, label, harness)` in `packages/application/src/testing/file-store.contract.ts` for `readBytes`, imported nothing from vitest. It covers:
  - F2: missing file and directory → `not_found`;
  - `too_large` before reading when size > `maxBytes`;
  - F4: an aborted signal rejects within 1 s, using the harness's `blocking` option;
  - F5: an error message is the reason only.

  The harness gives `make(files: Record<area/path, bytes>)` and `makeBlocking()`
- [X] T017 Implement `InMemoryFileStore` (`readBytes`; `summarize` throws "not implemented" until T034) in `packages/application/src/testing/in-memory-file-store.ts`. Run the T016 suite against it in `packages/application/src/testing/in-memory-file-store.contract.test.ts`. Export it from `packages/application/src/testing/index.ts`
- [X] T018 Write failing integration tests in `packages/infrastructure/src/files/local-file-store.int.test.ts`, against a real temp directory with two areas. Run the T016 suite against `LocalFileStore`, plus the FR-039 cases for `readBytes`:
  - `pathProblem` paths (absolute, `..`, drive prefix) → `denied`;
  - a link inside the area pointing outside → `denied`, and the outside file's access time and content are untouched (skip link creation when the OS refuses it, as on Windows without privilege);
  - a link inside the area pointing inside → readable;
  - a file without read permission → `denied` (POSIX only)
- [X] T019 Implement `packages/infrastructure/src/files/sandbox.ts` (area roots passed through `realpath` once; `resolveInside(area, relativePath)` per research R5 steps 1–4; `openRegularFile(…, { maxBytes })` per step 5 with `O_NOFOLLOW` where defined, and the error mapping of step 6). Then implement `readBytes` in `packages/infrastructure/src/files/local-file-store.ts` (`summarize` throws "not implemented" until T036). Make T018 pass and export the store from `packages/infrastructure/src/index.ts`

### Contracts (`packages/contracts`)

- [X] T020 [P] Add `RunErrorCode` (the FR-005 codes plus `RUN_STALLED`) to a new `packages/contracts/src/schedules/results.ts` and export it from `packages/contracts/src/index.ts`. contracts may not import domain, so the test that the enum equals the domain `TASK_ERROR_CODES` goes in `apps/api/src/schedules/payload-catalogue.unit.test.ts`

### Worker wiring skeleton and e2e harness (`apps/worker`)

- [X] T021 Create `apps/worker/src/composition/files.module.ts`, a global module that provides `FILE_STORE` → `LocalFileStore` from `WorkerConfig`. Import it in `apps/worker/src/worker.module.ts`. Change the registry factory in `apps/worker/src/composition/execution.module.ts` to build from a list `productionExecutors(deps)` that starts as the four stubs. Each story then replaces one entry
- [X] T022 Add a `realExecutors: true` option to `apps/worker/test/support/worker-harness.ts` (research R16). It:
  - creates temp `files/` and `uploads/` directories per harness, with a `writeFile(area, path, bytes)` helper;
  - sets `FILES_BASE_DIR`, `UPLOADS_DIR`, `MAX_UPLOAD_MB`, `SMTP_HOST` and `SMTP_PORT` on the worker config;
  - does not override `TASK_EXECUTORS`, so the production registry is used.

  The default (stub registry) is unchanged, and every 003 worker e2e test passes untouched. SMTP settings point at the Mailpit container from T048 when it exists. Until then, use `localhost` and an unused port.

  The harness also gains:
  - `overrides?: { token: symbol; value: unknown }[]`, applied with `overrideProvider`, for T083;
  - `insertScheduleRow({ type, payload, scheduleAt, timeoutMs? })`, which writes a schedule and its first run directly through `PrismaScheduleRepository` and hands them off, bypassing api validation, for T044;
  - `logs(): Record<string, unknown>[]`, which captures the worker logger's JSON records through a Pino destination stream, for T088.

  None of these get unit tests, because they are test support; T044, T083 and T088 exercise them

### Compose and containers

- [X] T023 Update `docker-compose.yml` per [contracts/configuration.md](./contracts/configuration.md#compose):
  - pin `SMTP_HOST: mailpit` and `SMTP_PORT: "1025"` in `x-app-env`;
  - mount `./samples/files:/data/files:ro` on the worker only;
  - keep the `uploads` volume on both api and worker;
  - remove the `files` volume;
  - add `mailpit` (`service_started`) to the worker's `depends_on`.

  In `apps/api/Dockerfile` and `apps/worker/Dockerfile`, run `mkdir -p /data/uploads && chown node:node /data/uploads` before `USER node`. Create `samples/files/README.md`, describing the samples each story adds
- [X] T024 Checkpoint: `pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test:unit && pnpm test:contract && pnpm test:integration` all pass, including every 001/002/003 test. `docker compose up --build` is healthy with the stub registry

**Checkpoint**: the foundation is ready, and 003 behaviour is unchanged.

---

## Phase 3: User Story 1: Read a file on schedule (Priority: P1) 🎯 MVP

**Goal**: a `FILE_READ` run returns `{ path, sizeBytes, mimeType, lineCount, sha256, preview }`
from one streaming pass inside the read area. A missing file, a directory or a link out fails
at once with the right code.

**Independent Test**: put a 3-line file in the read area and schedule a read due in a few
seconds. The result matches its real size, line count and SHA-256. A missing file fails after
one attempt with `FILE_NOT_FOUND` (quickstart §2.1).

### Tests for User Story 1 ⚠️

- [X] T025 [P] [US1] Write failing tests in `packages/domain/src/files/text-summary.unit.test.ts`. For `LineTally`, check:
  - empty text gives 0;
  - `"a"` gives 1;
  - `"a\n"` gives 1;
  - `"a\nb"` gives 2;
  - CRLF counts once;
  - a lone CR is not a line break;
  - chunks split anywhere give the same count.

  For `PreviewCollector`, check:
  - the limit is in code points;
  - a surrogate pair is never split across chunks;
  - `full` becomes true at the limit;
  - text pushed after that is ignored
- [X] T026 [P] [US1] Write failing tests in `packages/domain/src/files/media-types.unit.test.ts` for `mediaTypeFor`: every extension in [data-model.md §1.3](./data-model.md), case-insensitive, with a nested path and no extension → `application/octet-stream`
- [X] T027 [P] [US1] Extend the suite in `packages/application/src/testing/file-store.contract.ts` with F3 for `summarize`. Use known bytes:
  - an empty file;
  - a 3-line UTF-8 file without a final break;
  - a `latin1` file with `é` (0xE9);
  - invalid UTF-8 giving U+FFFD;
  - a `utf16le` file;
  - `previewChars` 10 on a long file.

  Assert the SHA-256 against a fixed expected hex
- [X] T028 [P] [US1] Write failing tests in `packages/application/src/execution/file-read-executor.unit.test.ts`, with `InMemoryFileStore`, `FakeClock` and `InMemoryLogger`:
  - success: the result shape and values, `path` as given, `mimeType` from the extension;
  - `not_found` → `FILE_NOT_FOUND`, permanent;
  - `denied` → `FILE_ACCESS_DENIED`, permanent;
  - `io` → `EXECUTOR_ERROR`, retryable;
  - an unexpected throw → `EXECUTOR_ERROR` whose message has no content;
  - exactly one `task.completed` or `task.failed` record with the [contracts/logging.md](./contracts/logging.md) fields;
  - SC-007: file content holding a marker string never appears in any log record or error message
- [X] T029 [P] [US1] Write `packages/application/src/execution/file-read-executor.contract.test.ts`. Run the 003 `describeTaskExecutorContract` against `FileReadExecutor` over `InMemoryFileStore`, with:
  - `makeFailing("permanent")` → a missing file;
  - `makeFailing("retryable")` → an `io` failure;
  - `makeSlow()` → a blocking store (X4)
- [X] T030 [P] [US1] Extend `packages/infrastructure/src/files/local-file-store.int.test.ts`:
  - run the T027 F3 cases against `LocalFileStore`;
  - the FR-039 cases (traversal, link out, missing, directory, permission) for `summarize`;
  - SC-005: summarise a generated 10 MB file in under 10 s, with memory growth well below the file size (sample `process.memoryUsage().rss` before and after; generous bound)
- [X] T031 [P] [US1] Write a failing worker e2e test in `apps/worker/test/file-read.e2e.test.ts`, with `realExecutors: true` and `describe.each` over both engines:
  - a 3-line file → `success` with the expected values;
  - `missing.txt` → `failed`, `attemptCount: 1`, `FILE_NOT_FOUND`;
  - a directory → `FILE_NOT_FOUND`;
  - a `latin1` file with `encoding: "latin1"` → a correct preview;
  - a link out of the area (where the OS allows it) → `FILE_ACCESS_DENIED`, one attempt;
  - a short timeout on a large file → `TASK_TIMEOUT` (US1 scenario 7)

### Implementation for User Story 1

- [X] T032 [P] [US1] Implement `packages/domain/src/files/text-summary.ts` (`LineTally`, `PreviewCollector`) and make T025 pass
- [X] T033 [P] [US1] Implement `mediaTypeFor` in `packages/domain/src/files/media-types.ts` and make T026 pass. Export T032 and T033 from `packages/domain/src/index.ts`
- [X] T034 [US1] Implement `summarize` in `packages/application/src/testing/in-memory-file-store.ts` without any `node:*` import (application rules):
  - **decoding**: `utf8` and `utf16le` with `TextDecoder` (non-fatal); `latin1` byte to code point; `ascii` the same with the high bit masked, matching Node;
  - **counting**: the domain `LineTally` and `PreviewCollector`;
  - **hashing**: `globalThis.crypto.subtle.digest("SHA-256", bytes)`.

  Make T027 pass for the in-memory store
- [X] T035 [US1] Implement `packages/application/src/execution/file-read-executor.ts` (deps: `FileStore`, `Clock`). It reads `fileReadView`, calls `summarize` with `ctx.signal`, maps `FileStoreError` reasons to catalogue errors (R3), adds `path` and `mimeType`, and logs per R4. Export it from `packages/application/src/index.ts`. Make T028 and T029 pass
- [X] T036 [US1] Implement `summarize` in `packages/infrastructure/src/files/local-file-store.ts` per research R6:
  - `createReadStream` from the opened handle, with `highWaterMark: 65536` and `signal`;
  - `createHash("sha256")` over the raw bytes;
  - `StringDecoder(encoding)`, feeding `LineTally` and `PreviewCollector`.

  Make T030 pass
- [X] T037 [P] [US1] Add `FileReadResultSchema` to `packages/contracts/src/schedules/results.ts` (per [contracts/task-results.md](./contracts/task-results.md)), with a unit test in `packages/contracts/src/schedules/results.unit.test.ts` using the example
- [X] T038 [US1] Replace the `FILE_READ` stub with `new FileReadExecutor(fileStore, clock)` in `productionExecutors` in `apps/worker/src/composition/execution.module.ts`
- [X] T039 [P] [US1] Add the samples `samples/files/hello.txt` (3 lines, UTF-8, no final break), `samples/files/latin1.txt` (ISO-8859-1 bytes; add a `.gitattributes` entry `samples/files/latin1.txt binary` so line endings and encoding are untouched) and `samples/files/nested/notes.txt`. Add the Bruno request `api-collection/schedules/create-file-read.bru` (one-off read of `hello.txt`)
- [X] T040 [US1] Make T031 pass for both engines. Checkpoint: `pnpm lint:arch && pnpm typecheck && pnpm test:unit && pnpm test:contract` are green

**Checkpoint**: the MVP. File-read tasks do real, sandboxed work on both engines.

---

## Phase 4: User Story 2: Fill a form from a JSON template (Priority: P2)

**Goal**: a `FORM_FILL` run returns `{ output }`, with types kept for whole-string placeholders,
defaults applied, and a permanent, key-only error when the data no longer fits the template.

**Independent Test**: push the invoice example without `currency`. The result equals the
documented output exactly, with `total` as a number (quickstart §2.2).

### Tests for User Story 2 ⚠️

- [X] T041 [P] [US2] Write failing tests in `packages/domain/src/forms/form-template.unit.test.ts`:
  - **US2 scenarios 1–5**: the invoice example's exact output; embedded text; a missing optional value with no default giving `null` (whole) and `""` (embedded); keys left unchanged;
  - **`matchesFieldType`**: each type; `date` accepts `2026-12-05` and `2026-12-05T08:00:00+07:00` and rejects `2026-13-01` and an offset-less date-time;
  - **values**: a supplied value beats the default (FR-027);
  - **`checkFormData`**: missing, invalid, both together, and an unknown placeholder counting as missing (Edge Cases);
  - **repeats**: a placeholder repeated at depth inside arrays and objects;
  - **non-string leaves**: numbers, booleans and null unchanged;
  - **dates in output**: whole and embedded
- [X] T042 [P] [US2] Extend `apps/api/src/schedules/payload-catalogue.unit.test.ts` so that, for every `FORM_FILL` value in the shared catalogue fixture, the domain's `matchesFieldType` agrees with the contracts' `matchesFieldType`. Add date edge values to `apps/api/src/schedules/invalid-payloads.fixture.ts` if it has none (research R10)
- [X] T043 [P] [US2] Write failing tests in `packages/application/src/execution/form-fill-executor.unit.test.ts`:
  - success → `{ output }`;
  - missing → `TEMPLATE_FIELD_MISSING`, permanent;
  - invalid → `TEMPLATE_FIELD_INVALID`;
  - both → `TEMPLATE_FIELD_MISSING`, with a message naming both lists;
  - the message names keys and never values (SC-007 marker values);
  - one log record (`fieldCount`).

  Also run `describeTaskExecutorContract` against it in `packages/application/src/execution/form-fill-executor.contract.test.ts`, with `makeFailing("permanent")` → data missing a required field. It has no slow variant, because the executor is synchronous: check that an already-aborted signal settles at once
- [X] T044 [P] [US2] Write a failing worker e2e test in `apps/worker/test/form-fill.e2e.test.ts`, with `realExecutors: true` and both engines: the invoice example gives the exact output. A stored payload whose data no longer fits gives `TEMPLATE_FIELD_MISSING` after one attempt. That payload is inserted with `insertScheduleRow` (T022), because the api refuses it (US2 scenario 4)

### Implementation for User Story 2

- [X] T045 [US2] Implement `packages/domain/src/forms/form-template.ts` (`matchesFieldType`, `valueOf`, `checkFormData`, `fillTemplate`, reusing `PLACEHOLDER_PATTERN` from `packages/domain/src/schedules/payloads/placeholders.ts`). Make T041 and T042 pass. Export it from `packages/domain/src/index.ts`
- [X] T046 [US2] Implement `packages/application/src/execution/form-fill-executor.ts` (deps: `Clock`) per research R10, and make T043 pass. Add `FormFillResultSchema` to `packages/contracts/src/schedules/results.ts` with its example test. Replace the `FORM_FILL` stub in `apps/worker/src/composition/execution.module.ts`. Add `api-collection/schedules/create-form-fill.bru` (the invoice push). Make T044 pass for both engines

**Checkpoint**: US1 and US2 both work on their own.

---

## Phase 5: User Story 3: Send an email on schedule (Priority: P3)

**Goal**: an `EMAIL` run sends one message through the configured SMTP server (Mailpit), with
`X-Run-Id`, and records `{ messageId, accepted, rejected }`. An unreachable server or a 4xx is
retried. A 5xx is a permanent `MAIL_REJECTED`.

**Independent Test**: schedule an email due in a few seconds. Exactly one message is in
Mailpit with the right subject, body format and recipients, and the result lists the accepted
recipients (quickstart §2.3).

### Tests for User Story 3 ⚠️

- [X] T047 [US3] Mailpit spike as a kept integration test in `packages/infrastructure/src/mail/mailpit-api.int.test.ts`, on a Testcontainers `axllent/mailpit:v1.29` (`GenericContainer`, ports 1025 and 8025). Pin down:
  - the REST calls the tests use (list messages, get a message with headers, delete all);
  - that `MP_SMTP_ALLOWED_RECIPIENTS` refuses other recipients with a 5xx;
  - how to trigger a 4xx with Chaos (`MP_ENABLE_CHAOS` plus `PUT /api/v1/chaos`, code 451);
  - that `bcc` recipients are delivered but absent from the headers.

  If anything differs from research R11, update R11 and [contracts/ports.md](./contracts/ports.md) before T052
- [X] T048 [US3] Create `packages/infrastructure/src/mail/test-support.ts`. It provides:
  - `startMailpit(options?: { allowedRecipients?: string; chaos?: boolean })` → `{ host, smtpPort, apiUrl, messages(), message(id), clear(), setChaos(code | null), stop() }`;
  - `unusedPort()`.

  It is used by the infrastructure integration tests and the worker harness (export it the same way `packages/infrastructure/src/health/test-support.ts` is exported). Wire it into `apps/worker/test/support/worker-harness.ts` for `realExecutors: true`
- [X] T049 [P] [US3] Declare `packages/application/src/ports/mailer.ts` per [contracts/ports.md](./contracts/ports.md#mailer-portsmailerts) (`OutgoingMail`, `MailReceipt`, `MailError`, `Mailer`, `MAILER`). Write `describeMailerContract` (M1, M2, M4, M5) in `packages/application/src/testing/mailer.contract.ts`. Implement `RecordingMailer` (with scripted modes accept, refuse-some, refuse-all-permanent, fail-temporary and block) in `packages/application/src/testing/recording-mailer.ts`, and run the suite against it in `packages/application/src/testing/recording-mailer.contract.test.ts`. Export them from the index files
- [X] T050 [P] [US3] Write failing tests in `packages/infrastructure/src/mail/classify-smtp-error.unit.test.ts`, covering every row of the research R11 table, built from Nodemailer-shaped errors:
  - `code`, `responseCode`, and `EENVELOPE` with `rejectedErrors` (all 5xx vs some 4xx);
  - `EAUTH` and an unknown code → unclassified;
  - the reason texts never contain an address from the input error's message or response
- [X] T051 [P] [US3] Write failing tests in `packages/application/src/execution/email-executor.unit.test.ts`, with `RecordingMailer`:
  - the message carries `to`, `cc`, `bcc`, the subject, and the body as HTML or text according to `isHtml` (FR-029);
  - the `X-Run-Id` header equals `ctx.runId`, the same on attempts 1 and 2 (FR-033);
  - the result shape;
  - a partial refusal is a success with `rejected`;
  - temporary → `MAIL_SEND_FAILED`, retryable;
  - permanent → `MAIL_REJECTED`, not retryable;
  - an unexpected error → `EXECUTOR_ERROR` without its message;
  - SC-007: addresses, subject and body markers never appear in logs or error messages;
  - one log record (`acceptedCount`, `rejectedCount`).

  Run `describeTaskExecutorContract` in `packages/application/src/execution/email-executor.contract.test.ts` (failing kinds through the recording mailer modes; `makeSlow` → block)
- [X] T052 [US3] Write failing integration tests in `packages/infrastructure/src/mail/nodemailer-mailer.int.test.ts`, against the T048 Mailpit (FR-040). Run `describeMailerContract` against `NodemailerMailer`, plus:
  - delivery read back through the REST API (subject, `X-Run-Id`, from = `SMTP_FROM`);
  - an HTML body vs a text body;
  - `cc` visible and `bcc` delivered but not in the headers;
  - partial refusal through the allow-list;
  - total refusal → `permanent`;
  - Chaos 451 → `temporary`;
  - an unreachable port → `temporary`;
  - abort while connecting to a black-hole address → rejects within 1 s
- [X] T053 [P] [US3] Write a failing worker e2e test in `apps/worker/test/email.e2e.test.ts`, with `realExecutors: true`, both engines and a Mailpit container:
  - US3 scenario 1 (2 `to`, 1 `cc`, HTML) → exactly one captured message, and the result has 3 accepted addresses;
  - scenario 2 (plain text);
  - scenario 3 (`bcc`);
  - scenario 4: Mailpit stopped, then the first attempt fails with `MAIL_SEND_FAILED`, Mailpit is restarted, and a later attempt succeeds with exactly one captured message (use a small `RETRY_BASE_DELAY_MS`);
  - scenario 6: every recipient refused → `MAIL_REJECTED` after one attempt

### Implementation for User Story 3

- [X] T054 [US3] Implement `packages/infrastructure/src/mail/classify-smtp-error.ts` and make T050 pass
- [X] T055 [US3] Implement `packages/infrastructure/src/mail/nodemailer-mailer.ts` per research R11:
  - the SMTP transport options;
  - a `from` of `SMTP_FROM`, `html` or `text`, `headers`;
  - a receipt normalised to address strings;
  - the abort race;
  - every error mapped through `classify-smtp-error`, with unclassified errors rethrown as a plain `Error` that carries only `name`/`code`.

  Export it from `packages/infrastructure/src/index.ts`. Make T052 pass
- [X] T056 [US3] Implement `packages/application/src/execution/email-executor.ts` (deps: `Mailer`, `Clock`) and make T051 pass. Add `EmailResultSchema` to `packages/contracts/src/schedules/results.ts` with its example test
- [X] T057 [US3] Provide `MAILER` → `NodemailerMailer` from `WorkerConfig` in `apps/worker/src/composition/files.module.ts`, and replace the `EMAIL` stub in `apps/worker/src/composition/execution.module.ts`. Add `api-collection/schedules/create-email.bru` (2 `to`, 1 `cc`, 1 `bcc`, HTML). Make T053 pass for both engines

**Checkpoint**: US1–US3 work on their own. Mail goes only to Mailpit.

---

## Phase 6: User Story 4: Upload files and import them (Priority: P4)

**Goal**: `POST /api/files` stores 1–N files all-or-nothing under unguessable references. A
`FILE_IMPORT` run parses each file independently, reports per file, and stores the rows of
exactly one attempt.

**Independent Test**: upload a valid CSV, a valid JSON file and a broken CSV, then import the
three references. The run is `success` with 2 imported and 1 `PARSE_ERROR`, the row counts
match, and the rows are stored with their source and row number (quickstart §2.4).

### Domain (`packages/domain`)

- [X] T058 [P] [US4] Write failing tests in `packages/domain/src/files/upload-rules.unit.test.ts`:
  - `isFileRef`;
  - `UploadRules.check`: allowed extensions in any case; `.exe` → `UnsupportedFileTypeError`; each declared-type row of research R12, including `application/vnd.ms-excel` for `.csv`, an empty or generic type, `; charset=utf-8` parameters, and `application/json` for `.csv` → refused;
  - over the limit → `UploadTooLargeError`;
  - the canonical type returned;
  - error details use `files[i]` and never the name
- [X] T059 [P] [US4] Write failing tests in `packages/domain/src/execution/import-format.unit.test.ts` (`resolveImportFormat`: requested `csv`/`json` win; `auto` by extension in any case; otherwise `[` after leading whitespace gives `json` and anything else `csv`) and in `packages/domain/src/execution/import-report.unit.test.ts` (`importOutcome`: mixed → the exact FR-022 result, in order; all failed → the first file's code, an `All N files failed` message, and retryable only if any entry is retryable; a single imported file with 0 rows → success)
- [X] T060 [US4] Implement `packages/domain/src/files/file-ref.ts`, `UploadRules` in `packages/domain/src/files/media-types.ts`, `packages/domain/src/files/errors.ts` (`InvalidUploadError`, `UnsupportedFileTypeError`, `UploadTooLargeError`, as in [data-model.md §1.6](./data-model.md)), `packages/domain/src/execution/import-format.ts` and `packages/domain/src/execution/import-report.ts`. Make T058 and T059 pass. Export them from `packages/domain/src/index.ts`

### Persistence (`packages/infrastructure`, migration `0003_task_handlers`)

- [X] T061 [US4] Add the `UploadedFile` and `ImportedRecord` models to `packages/infrastructure/prisma/schema.prisma` and create `packages/infrastructure/prisma/migrations/0003_task_handlers/migration.sql` (with `pnpm db:migrate:dev --create-only`, then hand-add the CHECKs) per [data-model.md §3](./data-model.md):
  - the `id` pattern CHECK;
  - `size_bytes >= 0`;
  - `row_number >= 1`;
  - `UNIQUE(run_id, source_file, row_number)`;
  - the FK to `task_runs` with `ON DELETE RESTRICT`;
  - a `bigint` identity id.

  Extend `packages/infrastructure/src/persistence/prisma/migrations.int.test.ts` to assert the tables and constraints. Never edit `0000`–`0002`
- [X] T062 [P] [US4] Declare `packages/application/src/ports/uploaded-file-repository.ts`, `packages/application/src/ports/imported-record-repository.ts` and `packages/application/src/ports/file-ref-generator.ts` per [contracts/ports.md](./contracts/ports.md). Write the contract suites `packages/application/src/testing/uploaded-file-repository.contract.ts` (round trip; all-or-nothing on a duplicate reference; `null` for an unknown reference), `packages/application/src/testing/imported-record-repository.contract.ts` (R1–R5, with R4 as two concurrent calls) and `packages/application/src/testing/file-ref-generator.contract.ts` (the pattern, 10 000 distinct values)
- [X] T063 [US4] Implement `InMemoryUploadedFiles`, `InMemoryImportedRecords` (serialised per run, with the same superseded rule) and `SequentialFileRefGenerator` in `packages/application/src/testing/`. Run the T062 suites against them in matching `*.contract.test.ts` files. Export them from `packages/application/src/testing/index.ts`
- [X] T064 [US4] Write failing integration tests in `packages/infrastructure/src/persistence/prisma/prisma-uploaded-file-repository.int.test.ts` and `packages/infrastructure/src/persistence/prisma/prisma-imported-record-repository.int.test.ts` that run the T062 suites against Prisma, plus:
  - 5 000 rows stored in one call;
  - a lower attempt after a higher one → `superseded`, with the rows unchanged;
  - a signal aborted during the insert → rollback, with the previous rows intact;
  - a transaction longer than 5 s does not hit Prisma's default timeout.

  Implement `packages/infrastructure/src/persistence/prisma/prisma-uploaded-file-repository.ts` and `packages/infrastructure/src/persistence/prisma/prisma-imported-record-repository.ts` per research R8 (an advisory lock with `hashtextextended`, the max-attempt guard, delete then `createMany` in chunks of 1 000, an abort check before commit, the transaction `timeout`). Make the tests pass
- [X] T065 [P] [US4] Write `packages/infrastructure/src/files/crypto-file-ref-generator.ts` and run the T062 suite against it in `packages/infrastructure/src/files/crypto-file-ref-generator.contract.test.ts`

### Parsing (`packages/infrastructure`)

- [X] T066 [US4] csv-parse 7 spike as a kept unit test in `packages/infrastructure/src/parsing/csv-parse-api.unit.test.ts`. Pin down:
  - the async-iterator API over written chunks;
  - `bom`;
  - `skip_empty_lines`;
  - `relax_column_count`;
  - the `CsvError` `code` values for an unclosed quote and an invalid quote, and that their messages quote input.

  If anything differs from research R7, update R7 before T069
- [X] T067 [P] [US4] Declare `packages/application/src/ports/import-parser.ts` (`ImportParser`, `ImportParseError`, `IMPORT_PARSER`). Write failing tests in `packages/infrastructure/src/parsing/csv-json-import-parser.unit.test.ts` for every Edge Case and research R7 rule:
  - **CSV**: a header and 3 rows → 3 objects of strings; quoted commas and line breaks; `""` escapes; BOM ignored; blank lines skipped; a header-only file → 0 rows; an empty or repeated header name → `header: …`; a row with too many or too few values → `row N: wrong number of values` (with N counting data rows after a multi-line quoted value); an unclosed quote → a fixed reason;
  - **JSON**: an array of 2 objects (types kept); `[]` → 0 rows; a top-level object, `[1]`, or malformed JSON → the fixed reasons;
  - **both formats**: a 0-byte file → `file is empty`; invalid UTF-8 → `not valid UTF-8` (subject to T002); an aborted signal → rejects; no reason ever contains a marker value from the file
- [X] T068 [P] [US4] Write `describeImportParserContract` (P1–P4, research R7) in `packages/application/src/testing/import-parser.contract.ts`, importing nothing from vitest. Implement `ScriptedImportParser` (keyed by input bytes → rows, `ImportParseError` or block until abort) in `packages/application/src/testing/scripted-import-parser.ts`, and run the suite against it in `packages/application/src/testing/scripted-import-parser.contract.test.ts`. Export both from `packages/application/src/testing/index.ts`
- [X] T069 [US4] Implement `packages/infrastructure/src/parsing/csv-json-import-parser.ts` and make T067 pass. Export it from `packages/infrastructure/src/index.ts`
- [X] T070 [US4] Run `describeImportParserContract` against `CsvJsonImportParser` in `packages/infrastructure/src/parsing/csv-json-import-parser.contract.test.ts`

### Upload store and use case

- [X] T071 [P] [US4] Declare `packages/application/src/ports/upload-store.ts` (`UploadStore`, `UPLOAD_STORE`). Write `describeUploadStoreContract` (U1–U3) in `packages/application/src/testing/upload-store.contract.ts`, implement `InMemoryUploadStore` (sharing `InMemoryFileStore`'s map) in `packages/application/src/testing/in-memory-file-store.ts`, and run the suite in `packages/application/src/testing/in-memory-upload-store.contract.test.ts`
- [X] T072 [US4] Write failing integration tests in `packages/infrastructure/src/files/local-upload-store.int.test.ts` that run the T071 suite against `LocalUploadStore` over a temp upload area, plus:
  - a committed file is mode `0444` (POSIX);
  - the SHA-256 equals `sha256sum`;
  - a `tempId` with `/` or `..` and a `ref` that is not a `FileRef` reject (U3);
  - `discard` and `remove` never reject on missing files.

  Implement `packages/infrastructure/src/files/local-upload-store.ts` and make the tests pass
- [X] T073 [P] [US4] Write failing tests in `packages/application/src/use-cases/files/upload-files.unit.test.ts`, with the in-memory store, repository and generator and `FakeClock`:
  - 2 files → the response in order with canonical `mimeType`, rows with `uploadedAt = clock.now()`, and files readable by reference;
  - 0 files or more than the maximum → `InvalidUploadError`;
  - one bad extension among good files → `UnsupportedFileTypeError`, every temp file discarded, no row, no committed file (H1);
  - an oversize file → `UploadTooLargeError`;
  - `insertMany` failing → committed files removed and the error rethrown;
  - the original name normalised (control characters stripped, NFC, at most 255);
  - logs `files.uploaded` and `files.upload_rejected` without names
- [X] T074 [US4] Implement `packages/application/src/use-cases/files/upload-files.ts` per research R12 steps 1–6 and [data-model.md §2.2](./data-model.md). Make T073 pass and export it from `packages/application/src/index.ts`

### Import executor

- [X] T075 [P] [US4] Write failing tests in `packages/application/src/execution/file-import-executor.unit.test.ts`, with in-memory ports, `ScriptedImportParser` (T068) and `FakeClock`:
  - US4 scenario 5 (CSV, JSON and a broken CSV) → the exact result, with rows passed to `replaceForAttempt` carrying `sourceFile` as given, data-row numbers and `dataset`;
  - an unknown `fileRef` → `FILE_NOT_FOUND` for that file;
  - a path file over `MAX_UPLOAD_MB` → `FILE_TOO_LARGE`;
  - format by the upload's original name;
  - all failed → the run-level error per `importOutcome`, with nothing stored;
  - a retryable file error plus a permanent one, all failing → retryable;
  - a store failure → `EXECUTOR_ERROR`, retryable;
  - `superseded` → still resolves with the report;
  - the signal is checked between files;
  - SC-007: no row content in logs or messages;
  - one log record with counts and `stored`.

  Run `describeTaskExecutorContract` in `packages/application/src/execution/file-import-executor.contract.test.ts` (`makeSlow` → a blocking `FileStore`)
- [X] T076 [US4] Implement `packages/application/src/execution/file-import-executor.ts` per research R8 and R9 (deps: `FileStore`, `UploadedFileRepository`, `ImportParser`, `ImportedRecordRepository`, `Clock`; option `maxFileBytes`). Make T075 pass and export it

### Contracts and api (`packages/contracts`, `apps/api`)

- [X] T077 [P] [US4] Add `packages/contracts/src/files.ts` (`UPLOAD_FIELD`, `ALLOWED_UPLOAD_EXTENSIONS`, `UploadedFileSchema`, `UploadFilesResponseSchema`) and `FileImportResultSchema` in `packages/contracts/src/schedules/results.ts`. Add `UNSUPPORTED_FILE_TYPE` to `ErrorCode` in `packages/contracts/src/errors.ts`. Unit-test the examples from [contracts/http-files.md](./contracts/http-files.md) and [contracts/task-results.md](./contracts/task-results.md)
- [X] T078 [US4] multer spike as a kept e2e test in `apps/api/test/multer-intake.e2e.test.ts`, on a throwaway Nest app with `FilesInterceptor("files", 2, { dest, limits })`. Pin down:
  - that a UTF-8 file name like `khách-hàng.csv` arrives intact, or which option makes it so (research R12);
  - the `cause.code` for too large, too many files and another field;
  - that multer removes its temp files on each error

  If anything differs from research R12, update R12 before T080
- [X] T079 [P] [US4] Write failing tests:
  - in `apps/api/src/http/all-exceptions.filter.unit.test.ts`, an `HttpException` whose `cause.code` is `LIMIT_FILE_SIZE` → `413 PAYLOAD_TOO_LARGE`, and `LIMIT_FILE_COUNT`, `LIMIT_UNEXPECTED_FILE` and busboy errors → `400 VALIDATION_ERROR`, all with fixed messages that echo no field name;
  - in `apps/api/src/http/domain-error-status.unit.test.ts`, `UNSUPPORTED_FILE_TYPE` → 415 and `PAYLOAD_TOO_LARGE` → 413
- [X] T080 [US4] Implement the T079 mapping in `apps/api/src/http/all-exceptions.filter.ts` and the two entries in `apps/api/src/http/domain-error-status.ts`. Make T079 pass
- [X] T081 [P] [US4] Write a failing e2e test in `apps/api/test/files-upload.e2e.test.ts` (FR-013–FR-016, SC-008, H1–H4), using a temp `UPLOADS_DIR`. Check:
  - 2 valid files → `201` with the body parsed by `UploadFilesResponseSchema`, files present as `<ref>` in the upload area, and rows in `uploaded_files`;
  - an oversize file, a `.exe`, a contradicting type, no files, 21 files and another field → the codes in the [contracts/http-files.md](./contracts/http-files.md) table;
  - after each refusal, the upload area (including `.incoming`) holds no new file and the table no new row;
  - references are distinct and do not contain the original name
- [X] T082 [US4] Create `apps/api/src/files/files.controller.ts` (`POST /api/files`: `FilesInterceptor(UPLOAD_FIELD, maxImportFiles)` → map multer's files to `UploadFilesInput` with a local structural type, call `UploadFiles`, return `201`) and `apps/api/src/composition/files.module.ts`:
  - `MulterModule.registerAsync` with `dest = <UPLOADS_DIR>/.incoming` and the limits;
  - `UPLOAD_STORE` → `LocalUploadStore`;
  - `UPLOADED_FILE_REPOSITORY` → Prisma;
  - `FILE_REF_GENERATOR` → crypto;
  - `UploadFiles` built with `useFactory`.

  Import it in `apps/api/src/app.module.ts`. Document the endpoint in `apps/api/src/http/openapi.ts` and `apps/api/src/http/openapi-schemas.ts` (multipart, `201`/`400`/`413`/`415`) and extend `apps/api/src/http/openapi.unit.test.ts`. Make T081 pass

### Worker wiring and end-to-end

- [X] T083 [P] [US4] Write failing worker e2e tests, with `realExecutors: true` and both engines:
  - in `apps/worker/test/file-import.e2e.test.ts`:
    - US4 scenario 5 with files written to the upload area and rows inserted through `PrismaUploadedFileRepository`, plus one path entry → the exact result, with stored rows queried by run (source, row number, dataset);
    - scenario 6 (all fail) → `failed`;
    - scenario 7 (unknown reference);
    - scenario 9 (auto format);
    - SC-004: 20 files with a known mix → per-file counts, and the stored row count equals `rowsImported`;
    - SC-005: 20 generated CSV files of 1 MB each, given as path entries, end `success` within the default 60 s `timeoutMs`, with `finishedAt − startedAt` under 60 000 ms. Run this case on the BullMQ engine only, because timing does not depend on the engine;
    - FR-017: two `FILE_IMPORT` schedules that reference the same upload each end `success`. Each run has its own stored rows (same count, different `run_id`), and the uploaded file's bytes and SHA-256 are unchanged afterwards;
  - in `apps/worker/test/import-retry.e2e.test.ts`, US4 scenario 8. The harness `overrides` (T022) replace `FILE_STORE` with `BlockOnceFileStore` (new, `packages/application/src/testing/block-once-file-store.ts`), which delegates to the real store and blocks until abort on the first `readBytes` call for the **last** file. Run `describeFileStoreContract` against it, wrapping `InMemoryFileStore`, in `packages/application/src/testing/block-once-file-store.contract.test.ts`. Attempt 1 has parsed earlier files and then times out (`timeoutMs` 1000). Attempt 2 succeeds, and the stored rows are exactly one copy, all with `attempt_no = 2`. The late-finisher case (a lower attempt storing after a higher one) is covered by the repository contract R3 (T062/T064)
- [X] T084 [US4] Provide `UPLOADED_FILE_REPOSITORY`, `IMPORTED_RECORD_REPOSITORY` and `IMPORT_PARSER` in `apps/worker/src/composition/files.module.ts`, and replace the `FILE_IMPORT` stub with `FileImportExecutor` (`maxFileBytes = MAX_UPLOAD_MB × 2²⁰`) in `apps/worker/src/composition/execution.module.ts`. Make T083 pass for both engines
- [X] T085 [US4] Write `apps/worker/test/upload-import.e2e.test.ts` (SC-008, FR-041), with `realExecutors: true` and both engines. Start the api in-process with `apps/api/test/support/create-test-app.ts`, sharing the harness's Postgres and upload area. `POST /api/files` with `customers.csv` and `orders.json` returns 2 references. A `FILE_IMPORT` created through the api with those references is run by the worker to `success` with `rowsImported: 5`, so every accepted reference was imported
- [X] T086 [P] [US4] Add the samples `samples/files/customers.csv` (a header and 3 rows), `samples/files/orders.json` (2 objects) and `samples/files/broken.csv` (row 2 has an extra value). Add the Bruno requests `api-collection/files/upload.bru`, `api-collection/errors/upload-too-large.bru`, `api-collection/errors/upload-unsupported-type.bru`, `api-collection/errors/upload-no-files.bru` and `api-collection/schedules/create-file-import.bru` (references from the upload response through a Bruno variable)

**Checkpoint**: every user story is complete, and all four task types do real work on both
engines.

---

## Phase 7: Polish and cross-cutting concerns

- [X] T087 [P] Write `apps/worker/src/composition/execution.module.unit.test.ts` (FR-001): resolve `TASK_EXECUTORS` from `ExecutionModule.forRoot(config)` with stub adapters. Each `TaskType` maps to its real executor class, and none is a `StubTaskExecutor`
- [X] T088 [P] Write an e2e log-hygiene test in `apps/worker/test/log-hygiene.e2e.test.ts` (SC-007, FR-006, FR-007). Run one task of each type, with marker values in file content, form values, addresses, subject and body, capturing records with the harness `logs()` (T022). No marker appears in any log record or in any stored `error_message` or `last_error`, and each run has exactly one `task.completed` or `task.failed` record with the correlation fields
- [X] T089 [P] OpenAPI documentation (FR-036, research R15) in `apps/api/src/http/openapi-schemas.ts` and `apps/api/src/http/openapi.ts`: register the four result schemas as named components, describe the run item's `result` as one of them by `type`, and document the `RunErrorCode` enum with retryable flags in the runs response description. Extend `apps/api/src/http/openapi.unit.test.ts`
- [X] T090 [P] Update `README.md`:
  - a "Task types" section with each payload, result and error code;
  - the upload endpoint and its limits;
  - the run-level error catalogue (permanent vs retryable, SC-010);
  - local-dev `FILES_BASE_DIR` and `UPLOADS_DIR`;
  - Mailpit;
  - the `samples/files` read area;
  - the note that leftover `.incoming` files are not swept (research R12)
- [X] T091 [P] Update `docs/architecture.md` (§4 ports and executors, §5 tables, §8 mounts and config) and `docs/api-contract.md` (§3 `POST /api/files` errors, §4 the file-read result shape, §5 `MAIL_REJECTED`, `FILE_TOO_LARGE`, `UNSUPPORTED_FILE_TYPE` 415) per [research.md R18](./research.md#r18-reference-doc-deviations-claudemd-say-why). Do not copy assignment text
- [X] T092 Run the full gate: `pnpm lint && pnpm lint:arch && pnpm typecheck && pnpm test`. If Prettier reports CRLF issues, use `--end-of-line auto` (project memory). Every 001–003 suite stays green, and so does the engine contract suite for both engines. Fix any failure without weakening tests, lint or architecture rules
- [X] T093 Run [quickstart.md](./quickstart.md) §2 by hand on `docker compose up --build`, once with `SCHEDULER_ENGINE=bullmq` and once with `db`. The stack is healthy, each story's manual check gives the documented outcome, and Mailpit holds every message. Record any deviation as a new task before closing the feature

---

## Dependencies and execution order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies. T002 is approved and applied.
- **Foundational (Phase 2)**: depends on Setup. It blocks every story.
- **US1 (Phase 3)**: depends on Foundational only. This is the MVP.
- **US2 (Phase 4)**: depends on Foundational only. It uses no file or mail port.
- **US3 (Phase 5)**: depends on Foundational only.
- **US4 (Phase 6)**: depends on Foundational. It reuses `FileStore.readBytes` and the sandbox
  (T015–T019, foundational). It does not need US1's `summarize`.
- **Polish (Phase 7)**: depends on every story. T087 needs all four real executors wired.

### Within each story

- Test tasks come before their implementation task and must fail first.
- The order is domain → ports and test doubles → adapters → executor or use case →
  composition root → e2e.
- Spikes (T047, T066, T078) come before the adapter they pin down.

### Shared-file sequencing (not parallel)

- `apps/worker/src/composition/execution.module.ts`: T021 → T038 → T046 → T057 → T084.
- `apps/worker/src/composition/files.module.ts`: T021 → T057 → T084.
- `packages/contracts/src/schedules/results.ts`: T020 → T037 → T046 → T056 → T077.
- `packages/application/src/testing/in-memory-file-store.ts`: T017 → T034 → T071.
- `packages/infrastructure/src/files/local-file-store.ts`: T019 → T036.
- `apps/worker/test/support/worker-harness.ts`: T022 → T048.
- `apps/api/src/http/openapi*.ts`: T082 → T089.
- Import parser: T067 → T068 → T069 → T070; T068 comes before T075.
- Upload and import e2e: T082 and T084 → T085.

---

## Parallel example: Foundational

```text
T004 task-error-catalogue tests    T005 payload view tests
T010 config tests                  T012 check-directories tests
T016 FileStore contract suite      T020 RunErrorCode (contracts)
```

## Parallel example: User Story 1

```text
T025 text-summary tests   T026 media-types tests   T027 FileStore F3 cases
T028 executor unit tests  T029 executor contract   T030 LocalFileStore int   T031 worker e2e
then: T032 ∥ T033 → T034 → T035 → T036 → T038 → T040
```

## Parallel example: User Story 4

```text
T058 upload-rules tests ∥ T059 import format/report tests → T060
T062 ports + suites → T063 in-memory ∥ T064 Prisma ∥ T065 crypto generator
T066 csv-parse spike → T067 parser tests → T068 parser contract + double → T069 parser → T070
T071 upload store suite → T072 LocalUploadStore;  T073 → T074 UploadFiles
T075 → T076 import executor;  T077 contracts;  T078 multer spike → T079 → T080 → T081 → T082
T083 → T084 → T085;  T086 samples and Bruno
```

---

## Implementation strategy

### MVP first (User Story 1)

1. Phase 1 (T001–T003) and Phase 2 (T004–T024).
2. Phase 3 (T025–T040): file read on both engines.
3. **Stop and validate**: quickstart §2.1. The other three types still run the stub.

### Incremental delivery

1. Add US2 (form fill, which has no external resource). Validate with quickstart §2.2.
2. Add US3 (email through Mailpit). Validate with quickstart §2.3.
3. Add US4 (upload and import, the largest). Validate with quickstart §2.4.
4. Phase 7: FR-001 proof, log hygiene, docs, the full gate and the compose run on both
   engines.

Each story replaces exactly one stub in `productionExecutors`. The worker stays shippable after
every checkpoint.

---

## Notes

- Commit per task or per small group, using Conventional Commits, for example
  `feat(004): file read executor` or `test(004): LocalFileStore sandbox`.
- Never edit migrations `0000`–`0002`. Never send real mail. Never touch files outside the
  temp areas, `FILES_BASE_DIR` or `UPLOADS_DIR`.
- No `any` or `@ts-ignore` without an adjacent comment. Library error objects (Nodemailer,
  csv-parse, `JSON.parse`) are read through narrow structural types.
- If a spike or a test shows that the spec or plan is wrong, stop, propose the change, update
  the artifacts, and then continue (CLAUDE.md).
