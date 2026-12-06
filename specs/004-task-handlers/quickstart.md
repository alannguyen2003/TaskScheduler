# Quickstart: validating Task Handlers (004)

This guide shows how to prove the feature works, first through the automated suites and then
by hand on the composed stack. The shapes are in [contracts/](./contracts/) and the rules in
[data-model.md](./data-model.md).

## Prerequisites

- Node 22, pnpm, and Docker running (Testcontainers starts Postgres, Redis and Mailpit).
- `pnpm install`. This adds `csv-parse` and `nodemailer` to `@sta/infrastructure`.
- `pnpm db:generate`, after the schema change.

## 1. Automated gates (Definition of Done)

```bash
pnpm lint && pnpm lint:arch && pnpm typecheck
pnpm test:unit          # domain rules, executors, UploadFiles, parser, SMTP classification
pnpm test:contract      # FileStore / UploadStore / repositories / Mailer / FileRefGenerator + 003 TaskExecutor suite per executor
pnpm test:integration   # LocalFileStore sandbox, Prisma repositories, NodemailerMailer ↔ Mailpit, migration 0003
pnpm test:e2e           # api upload endpoint; worker: each task type × both engines
```

The table below lists what to expect.

| Check | Proves |
|---|---|
| `local-file-store.int.test.ts` (traversal, link out, missing, directory, permission, 10 MB < 10 s) | FR-009, FR-010, FR-039, SC-003, SC-005 |
| `nodemailer-mailer.int.test.ts` (delivery, HTML/text, cc/bcc, unreachable, 4xx, 5xx, partial) | FR-031, FR-040 |
| `prisma-imported-record-repository.int.test.ts` (R1–R5, concurrent replace) | FR-024, SC-004 |
| `files-upload.e2e.test.ts` (success plus each refusal, with the upload dir and table empty afterwards) | FR-013–FR-016, SC-008 |
| `task-types.e2e.test.ts` (both engines) | FR-041, SC-001, SC-002 |
| executor unit tests with marker values | FR-006, FR-007, SC-007 |
| 003 X4 suite per executor | FR-003, SC-009 |

## 2. Manual run on the composed stack

```bash
docker compose up --build            # or: SCHEDULER_ENGINE=db docker compose up --build
curl -s localhost:3000/ready         # → {"status":"ready",...}
```

The read area `/data/files` is `samples/files` (read-only). The Mailpit inbox is at
http://localhost:8025. The Bruno collection has a request for each step below
(`api-collection/files/`, `api-collection/schedules/create-*.bru`).

### 2.1 File read (User Story 1)

1. Create a `FILE_READ` schedule for `hello.txt` with `scheduleAt` a few seconds ahead.
2. Call `GET /api/schedules/:id/runs`. The run is `success`, with `lineCount: 3`, the
   `sha256` of the file (`sha256sum samples/files/hello.txt`) and a preview of the first
   characters.
3. Repeat with `path: "missing.txt"`. The run is `failed` with `attemptCount: 1` and
   `lastError.code = FILE_NOT_FOUND`.
4. Repeat with `latin1.txt` and `encoding: "latin1"`. The accented characters display
   correctly.

### 2.2 Form fill (User Story 2)

Push the invoice example from [contracts/task-results.md](./contracts/task-results.md) with
`currency` left out. The result equals that document's `output`, and `total` is a number.

### 2.3 Email (User Story 3)

1. Create an `EMAIL` schedule with two `to`, one `cc` and one `bcc` recipient and
   `isHtml: true`.
2. Check Mailpit: there is exactly one message with an HTML body and an `X-Run-Id` header.
   The `bcc` address is not in the headers.
3. Check the run result: `accepted` has 4 addresses and `rejected` is `[]`.
4. Retryable path: run `docker compose stop mailpit`, create a new email due now, and wait for
   the attempt to record `MAIL_SEND_FAILED`. Then run `docker compose start mailpit`. A later
   attempt succeeds.

### 2.4 Upload and import (User Story 4)

1. Upload three files:
   ```bash
   curl -s -F files=@samples/files/customers.csv -F files=@samples/files/orders.json \
        -F files=@samples/files/broken.csv localhost:3000/api/files
   ```
   The response is `201` with three `upl_…` references.
2. Create a `FILE_IMPORT` schedule with those references and `dataset: "demo"`. The run is
   `success` with `{ total: 3, succeeded: 2, failed: 1, rowsImported: 5 }`. The `broken.csv`
   entry has `PARSE_ERROR` and names its row.
3. The rows are in the database:
   ```bash
   docker compose exec postgres psql -U app -c \
     "select source_file, count(*), min(attempt_no), max(attempt_no) from imported_records group by 1"
   ```
   The query returns 2 groups (3 rows and 2 rows), each from a single attempt.
4. Refusals, each returning the documented error with nothing new in the upload volume:
   - `-F files=@x.exe` → `415 UNSUPPORTED_FILE_TYPE`;
   - an 11 MB file → `413 PAYLOAD_TOO_LARGE`;
   - no files → `400 VALIDATION_ERROR`.

## 3. Engine parity

Run section 2 once with `SCHEDULER_ENGINE=bullmq` and once with `SCHEDULER_ENGINE=db`. The
automated `task-types.e2e.test.ts` already runs both engines.
