# Implementation Plan: Task Handlers

**Branch**: `004-task-handlers` | **Date**: 2026-12-05 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/004-task-handlers/spec.md`

## Summary

The 003 stub is replaced by four real executors behind ports. An upload endpoint is added.

- **File read**: `FileReadExecutor` → `FileStore.summarize`. It makes one streaming pass that
  computes the size, SHA-256, line count and a code-point preview in the requested Node
  encoding. The path is resolved inside the read area: a lexical check, then `realpath`, then
  a containment check, then `O_NOFOLLOW` (R5, R6).
- **Form fill**: pure domain `checkFormData` and `fillTemplate` (R10). The executor has no
  ports.
- **Email**: `EmailExecutor` → `Mailer` (Nodemailer over SMTP, Mailpit outside production).
  It classifies failures as `MAIL_SEND_FAILED` (temporary) or `MAIL_REJECTED` (permanent),
  adds `X-Run-Id`, and a config guard stops real delivery outside production (R11).
- **Upload and import**:
  - `POST /api/files`: multer `dest` intake into `UPLOADS_DIR/.incoming`, then the
    `UploadFiles` use case. All-or-nothing validation, a crypto `upl_…` reference as the
    stored name, read-only files, and an `uploaded_files` row (R12).
  - `FileImportExecutor` parses each file independently (csv-parse or strict JSON). It builds
    the domain `importOutcome` and stores every row once per attempt with
    `ImportedRecordRepository.replaceForAttempt`: an advisory lock, a higher-attempt guard,
    delete and insert, and an abort check, in one transaction (R7–R9).
- **Cross-cutting**:
  - a domain error catalogue with safe message builders, and executors that only ever throw
    `TaskError` (R3);
  - `ExecutionContext.logger` for correlated `task.completed` and `task.failed` records (R4);
  - six new config variables with startup directory checks (R13);
  - compose with a read-only `samples/files` read area and a shared uploads volume (R14);
  - OpenAPI, README, the Bruno collection and the reference docs updated (R15, R18).

All decisions are in [research.md](./research.md) (R1–R18).

## Technical Context

**Language/Version**: TypeScript 6.0 (strict) on Node.js 22 LTS, ESM. Unchanged.

**Primary Dependencies**: the 001–003 stack (NestJS 12 with platform-express and its bundled
multer, Prisma 7, zod v4, Pino, BullMQ 6). New, in `packages/infrastructure` only:
- **csv-parse ^7** (R7);
- **nodemailer ^10** (R11, already named by the constitution);
- `@types/nodemailer` (dev) only if needed.

**Storage**: PostgreSQL 17. New migration `0003_task_handlers` adds the tables
`uploaded_files` and `imported_records` (data-model §3). The file system holds two areas:
`FILES_BASE_DIR` (read-only for the system) and `UPLOADS_DIR` (written by the api only,
files `0444`).

**Testing**: the Vitest projects from 001.
- Domain and executor unit tests with in-memory ports, `FakeClock` and marker values.
- Contract suites for every multi-implementation port, plus the 003 `TaskExecutor` suite per
  executor.
- Integration tests: real temp directories, Testcontainers Postgres and **Mailpit**.
- E2E: api upload tests, and worker tests of each task type with both engines (R17).

**Target Platform**: Linux containers through Docker Compose. The services are unchanged; the
mounts and SMTP env change.

**Project Type**: web application (monorepo: api, worker, web, layer packages).

**Performance Goals**: SC-005 must hold on a developer machine:
- a 10 MB file read finishes in under 10 s;
- an import of 20 × 1 MB files finishes in under 60 s.

Every executor stops within 1 s of abort (SC-009).

**Constraints**:
- no payload content in logs or messages (FR-006, SC-007);
- nothing is read outside the two areas (SC-003);
- no real mail outside production (FR-032);
- no new dependency in `domain` or `application`;
- the runs response shape is unchanged.

**Scale/Scope**:
- 4 executors and 1 use case;
- 7 new ports, plus 1 port extension (`ExecutionContext.logger`);
- 2 tables;
- 1 endpoint;
- 6 config variables;
- 5 log events;
- 6 sample files.

No NEEDS CLARIFICATION items remain. Three library details are pinned by spike tests in the
first task of their area:
- csv-parse 7 options and error codes (R7);
- multer and busboy UTF-8 file names (R12);
- Mailpit recipient allow-list and Chaos options (R11).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | How this plan complies | Pre | Post |
|---|---|---|---|---|
| I | Clean Architecture | Form rules, the error catalogue, import format and outcome, line and preview rules, upload rules, file references and payload views are in `domain` (pure). Executors, `UploadFiles`, ports and doubles are in `application` and use only `domain`. The file system, csv-parse, Nodemailer and Prisma are only in `infrastructure`. multer is only in `apps/api`, through Nest. `contracts` stays zod-only. `lint:arch` is unchanged and must stay green | ✅ | ✅ |
| II | Ports and Adapters | Every external resource goes through a port with a DI token: files (`FileStore`, `UploadStore`), parsing (`ImportParser`), rows (`ImportedRecordRepository`), uploads (`UploadedFileRepository`), mail (`Mailer`) and secure randomness (`FileRefGenerator`). `UploadFiles` is a plain class wired by `useFactory`. The controller only parses, maps, calls and presents. Upload refusals are `DomainError`s mapped to HTTP in `apps/api` | ✅ | ✅ |
| III | PostgreSQL Is the Source of Truth | Upload metadata and imported rows are in PostgreSQL. A reference is valid only if its row exists (R8). Row replacement is conditional on the attempt (a higher-attempt guard under an advisory lock), so a late finisher is a no-op (R8). Run state handling is unchanged (003) | ✅ | ✅ |
| IV | Interchangeable Engines | Executors are engine-agnostic. The worker e2e runs every task type on both engines (FR-041). No engine code changes | ✅ | ✅ |
| V | Test-First Where It Matters | Domain rules and executors are unit tested first. Contract suites cover `FileStore`, `UploadStore`, both repositories, `Mailer` and `FileRefGenerator` (in-memory vs real). The 003 executor suite runs per executor. Integration covers the sandbox and Mailpit. E2E covers create → run → success per type on both engines. `FakeClock` is used for durations | ✅ | ✅ |
| VI | Observability and Error Discipline | Executor records go through the correlated child logger (R4). Errors are classified by the catalogue (R3), and unexpected executor errors become a retryable `EXECUTOR_ERROR` without logging raw messages. Upload errors use the envelope with stable codes (`UNSUPPORTED_FILE_TYPE` is new). Nothing crashes a process | ✅ | ✅ |
| VII | Safety | Sandbox: realpath containment and `O_NOFOLLOW` on both areas (R5). Uploads are limited by size, count and the extension and type allow-list (R12). Mail is pinned to Mailpit in compose, and the config guard blocks non-local hosts outside production (R11). New variables are validated at startup and listed in `.env.example`. No secrets are added. The read area is mounted read-only | ✅ | ✅ |
| VIII | Simplicity | Two dependencies, each with a reason (R7, R11). Two tables required by the spec. Form fill has no port (R10). There is no staging table, `UnitOfWork` or upload sweeper. multer is used through Nest's `dest` option, so there is no direct dependency. One endpoint (`POST /api/files`) is already in the reference contract. The stub is kept for tests instead of deleting tests (R16) | ✅ | ✅ |
| IX | Frontend Discipline | No web change in this feature (005) | ✅ (n/a) | ✅ (n/a) |
| — | Tech and Ops constraints | The stack is unchanged (csv-parse is a parsing library; Nodemailer is named). Compose stays healthy with either engine. Migration `0003` is new and append-only. OpenAPI, README and Bruno are updated for `POST /api/files`. `/ready` does not check mail (spec, Assumptions) | ✅ | ✅ |
| — | Workflow gates | A layer is stated for every unit (Project Structure). Next come `/speckit-tasks`, then `/speckit-analyze` | ✅ | ✅ |

**Result**: PASS (pre-research) and PASS (post-design). There are no violations, so Complexity
Tracking is empty.

### Notes

- **Reference-doc deviations** are listed in
  [research.md R18](./research.md#r18-reference-doc-deviations-claudemd-say-why). A task
  updates `docs/architecture.md` (§4, §5, §8) and `docs/api-contract.md` (§3 file-read
  result, §5 `MAIL_REJECTED` and `FILE_TOO_LARGE`), as the spec requires.
- **Changes to 003 code** (additive):
  - `ExecutionContext` gains `logger`;
  - `runExecutorWithTimeout` passes it through;
  - the 003 executor contract suite supplies an `InMemoryLogger`;
  - the worker registry wires the real executors;
  - the worker e2e harness gets a `realExecutors` option with temp areas and Mailpit. Its
    default stays the stub registry, so 003's e2e tests are untouched (R16).
- **Changes to 001 and 002 code**:
  - the exception filter maps multer error codes (R12);
  - `DOMAIN_ERROR_STATUS_MAP` gains two entries;
  - the api payload catalogue test also checks the domain `matchesFieldType` (R10);
  - compose mounts change (R14).
- **Spec wording** (research, last section): FR-030 `messageId` means the `Message-ID`
  header, and invalid UTF-8 in an import is a `PARSE_ERROR`. Both were applied to spec.md on
  2026-12-05 with the user's approval, together with the `/speckit-analyze` remediation of
  FR-004, FR-005 and FR-024.
- **Branch**: `004-task-handlers` does not exist yet (the working tree is on `main`).
  Creating it is the first task.

## Project Structure

### Documentation (this feature)

```text
specs/004-task-handlers/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R18, dependencies, open spec wording
├── data-model.md        # Phase 1: domain rules, executors, use case, tables, invariants
├── quickstart.md        # Phase 1: validation guide
├── contracts/
│   ├── ports.md               # FileStore, UploadStore, repositories, ImportParser, Mailer, FileRefGenerator
│   ├── task-results.md        # result shape per type + run-level error catalogue
│   ├── http-files.md          # POST /api/files
│   ├── configuration.md       # 6 variables, compose, wiring
│   └── logging.md             # task.* and files.* events
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks; not created here)
```

### Source Code (repository root)

Each entry is annotated with its **package/layer** (Constitution workflow gate). Only new or
changed files are listed.

```text
packages/
  domain/                         # LAYER: domain (pure TS, zero deps)
    src/execution/task-error-catalogue.ts    # FR-005 table, taskError(), safe message builders
    src/execution/import-report.ts           # importOutcome (FR-022, FR-023)
    src/execution/import-format.ts           # resolveImportFormat (FR-019)
    src/schedules/payloads/views.ts          # typed payload views per type (R2)
    src/forms/form-template.ts               # matchesFieldType, checkFormData, fillTemplate (FR-025–FR-027)
    src/files/file-ref.ts                    # FileRef pattern
    src/files/media-types.ts                 # mediaTypeFor, UploadRules (R12)
    src/files/text-summary.ts                # LineTally, PreviewCollector (R6)
    src/files/errors.ts                      # InvalidUploadError, UnsupportedFileTypeError, UploadTooLargeError
    src/index.ts
    src/**/*.unit.test.ts
  application/                    # LAYER: application (depends on domain only)
    src/ports/task-executor.ts               # ExecutionContext + logger (R4)
    src/ports/file-store.ts                  # FileStore, FileStoreError
    src/ports/upload-store.ts
    src/ports/uploaded-file-repository.ts
    src/ports/import-parser.ts               # ImportParser, ImportParseError
    src/ports/imported-record-repository.ts
    src/ports/mailer.ts                      # Mailer, MailError
    src/ports/file-ref-generator.ts
    src/execution/file-read-executor.ts
    src/execution/file-import-executor.ts
    src/execution/form-fill-executor.ts
    src/execution/email-executor.ts
    src/execution/stub-task-executor.ts      # doc comment only: test/reference stand-in (R16)
    src/use-cases/execution/run-executor-with-timeout.ts   # pass ctx.logger
    src/use-cases/execution/execute-run.ts   # build the child logger for ctx
    src/use-cases/files/upload-files.ts
    src/testing/in-memory-file-store.ts      # + InMemoryUploadStore (shared map)
    src/testing/in-memory-uploaded-files.ts
    src/testing/in-memory-imported-records.ts
    src/testing/recording-mailer.ts
    src/testing/sequential-file-ref-generator.ts
    src/testing/scripted-import-parser.ts    # ImportParser test double (R7)
    src/testing/block-once-file-store.ts     # FileStore decorator for the import retry e2e test
    src/testing/file-store.contract.ts, upload-store.contract.ts, uploaded-file-repository.contract.ts,
                imported-record-repository.contract.ts, mailer.contract.ts, file-ref-generator.contract.ts,
                import-parser.contract.ts
    src/testing/task-executor.contract.ts    # context() supplies an InMemoryLogger
    src/index.ts, src/testing/index.ts
    src/**/*.unit.test.ts, *.contract.test.ts   # incl. the 003 executor suite per real executor
  infrastructure/                 # LAYER: infrastructure (adapters)
    prisma/schema.prisma                     # + UploadedFile, ImportedRecord
    prisma/migrations/0003_task_handlers/migration.sql   # tables, CHECKs, unique, FK
    src/files/sandbox.ts                     # area roots, resolve + realpath containment (R5)
    src/files/local-file-store.ts            # summarize, readBytes
    src/files/local-upload-store.ts          # commit (hash, rename, 0444), discard, remove
    src/files/crypto-file-ref-generator.ts
    src/files/check-directories.ts           # startup checks, exit 78 (R13)
    src/files/*.int.test.ts                  # FR-039 against real temp dirs; SC-005 timing
    src/parsing/csv-json-import-parser.ts    # csv-parse + JSON (R7)
    src/parsing/csv-json-import-parser.unit.test.ts   # + csv-parse 7 spike
    src/parsing/csv-json-import-parser.contract.test.ts   # ImportParser contract (R7)
    src/mail/nodemailer-mailer.ts            # R11
    src/mail/classify-smtp-error.ts          # + unit test
    src/mail/nodemailer-mailer.int.test.ts   # Mailpit container (FR-040) + Mailpit options spike
    src/mail/test-support.ts                 # Mailpit container + REST helpers (shared with worker e2e)
    src/persistence/prisma/prisma-uploaded-file-repository.ts
    src/persistence/prisma/prisma-imported-record-repository.ts   # advisory lock, guard, chunks (R8)
    src/persistence/prisma/*.int.test.ts     # repository contracts, concurrent replace, migration 0003
    src/config/schema.ts                     # + 6 variables, SMTP host guard (FR-032)
    src/index.ts
    package.json                             # + csv-parse, nodemailer
  contracts/                      # LAYER: contracts (zod only)
    src/files.ts                             # UPLOAD_FIELD, UploadFilesResponseSchema, allowed extensions
    src/schedules/results.ts                 # 4 result schemas, RunErrorCode
    src/errors.ts                            # + UNSUPPORTED_FILE_TYPE
    src/index.ts, *.unit.test.ts

apps/
  api/                            # COMPOSITION ROOT (NestJS HTTP)
    src/composition/files.module.ts          # MulterModule.registerAsync(dest, limits), UploadFiles wiring
    src/files/files.controller.ts            # POST /api/files → UploadFiles → presenter
    src/http/all-exceptions.filter.ts        # multer code mapping (R12)
    src/http/domain-error-status.ts          # + UNSUPPORTED_FILE_TYPE 415, PAYLOAD_TOO_LARGE 413
    src/http/openapi.ts, openapi-schemas.ts  # upload endpoint, result components, run error enum
    src/schedules/payload-catalogue.unit.test.ts   # domain matchesFieldType agrees with contracts
    src/start-api.ts, src/check-config.ts    # directory checks (R13)
    Dockerfile                               # /data/uploads owned by node
    test/files-upload.e2e.test.ts            # FR-013–FR-016, SC-008
  worker/                         # COMPOSITION ROOT (Nest application context)
    src/composition/execution.module.ts      # registry of the 4 real executors + adapters
    src/composition/files.module.ts          # LocalFileStore, repositories, parser, mailer
    src/main.ts / bootstrap.ts               # directory checks before boot (R13)
    Dockerfile                               # /data/uploads owned by node
    test/support/worker-harness.ts           # + realExecutors option: temp areas, Mailpit (default stays stubs, R16)
    src/composition/execution.module.unit.test.ts   # FR-001: production registry holds no StubTaskExecutor
    test/task-types.e2e.test.ts              # both engines: each type → success; permanent → 1 attempt; mail retry
    test/import-retry.e2e.test.ts            # timeout → retry → one copy of rows (SC-004)
    test/upload-import.e2e.test.ts           # api upload → worker import by reference (SC-008)

samples/files/                               # hello.txt, latin1.txt, customers.csv, orders.json, broken.csv, nested/notes.txt
docker-compose.yml                           # worker: samples bind mount (ro); SMTP pinned; uploads volume; depends_on mailpit
.env.example                                 # + 6 variables
.gitignore                                   # + /.data/
README.md                                    # task types, upload, results, error catalogue, local dev paths
api-collection/files/upload.bru, api-collection/errors/upload-*.bru, api-collection/schedules/create-<type>.bru
docs/architecture.md, docs/api-contract.md   # R18 deviations
```

**Structure Decision**: this is the existing monorepo layout. No new package is added.
New domain folders are `forms/` and `files/`, next to `schedules/` and `execution/`.
Executors sit next to 003's stub in `application/src/execution/`. The upload use case goes
in a new `use-cases/files/` folder. Adapters are grouped by resource under
`infrastructure/src/{files,parsing,mail}/`.

## Phase outputs

- **Phase 0**: [research.md](./research.md). All unknowns are resolved (R1–R18), with the
  dependency table and the open spec wording.
- **Phase 1**:
  - [data-model.md](./data-model.md);
  - [contracts/](./contracts/): ports, task results, the upload endpoint, configuration,
    logging;
  - [quickstart.md](./quickstart.md).
- **Agent context**: no Spec Kit agent-context script is installed. The "Commands" section of
  CLAUDE.md is unchanged, because no root scripts are added.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations. This section is intentionally empty.
