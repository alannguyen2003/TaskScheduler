# Research: Task Handlers (004)

These are the Phase 0 decisions for [plan.md](./plan.md). Each entry gives the decision, the
reason for it and the alternatives that were rejected. Requirement ids (FR-, SC-) refer to
[spec.md](./spec.md). "003 X1" and similar ids refer to
`specs/003-scheduler-engine/contracts/task-executor.md`.

The decisions of 001, 002 and 003 still apply unless an entry here changes one and says so.

---

## R1. Layer placement

**Decision**: each concern lives in exactly one layer.

| Concern | Layer | Why there |
|---|---|---|
| Error catalogue (code → retryable) and safe message builders; typed payload views; form validation and filling; import format detection; the run-level import report (FR-023); the line count and preview rules; file references; media types by extension; upload rules (extension, declared type, size, count) | `packages/domain` | Pure rules with no I/O. Everything they need is passed in |
| The four executors; the `UploadFiles` use case; ports `FileStore`, `ImportParser`, `ImportedRecordRepository`, `UploadStore`, `UploadedFileRepository`, `Mailer`, `FileRefGenerator`; in-memory test doubles and contract suites | `packages/application` | Orchestration through ports only (Constitution II) |
| Sandboxed local file access, upload commit, CSV/JSON parsing (csv-parse), SMTP (Nodemailer), Prisma repositories, migration `0003_task_handlers`, config variables, startup directory checks | `packages/infrastructure` | File system, libraries and drivers |
| `POST /api/files` controller and multipart intake; worker executor registry | `apps/api`, `apps/worker` | Composition roots |
| Upload response schema, result schemas (documentation), `UNSUPPORTED_FILE_TYPE` | `packages/contracts` | HTTP shapes |

`apps/web` does not change. The upload and result screens belong to 005.

---

## R2. Typed payload views (FR-011, FR-019, FR-025, FR-029)

**Decision**: domain gains read-only views of a stored `TaskPayload`, one per type:
`fileReadView`, `fileImportView`, `formFillView` and `emailView`. Each returns a typed object.
The contracts defaults are already applied when the payload is stored (002 research R2), and
a view applies them again if a field is missing. A view throws `TypeError` if it gets a
payload of another type. That can only happen through a programming error, and it surfaces
as `EXECUTOR_ERROR` (003 X3).

**Why**: `TaskPayload.value` is an untyped `JsonObject`. `application` may not import
`contracts`, so the zod types are not available to it. The views keep every executor free of
casts.

**Rejected**:
- Executors cast `payload.value as …`: this breaks the "no unexplained casts" rule in four
  places.
- Re-parsing with zod in the worker: zod is not allowed in `application`.

---

## R3. Error catalogue and safe messages (FR-004–FR-006, SC-007, SC-010)

**Decision**: `packages/domain/src/execution/task-error-catalogue.ts` holds the FR-005 table
as `TASK_ERROR_CODES`, a map from code to retryable flag. It also exports `taskError(code,
message)`, which builds a `TaskError` with the flag from the table, so no caller can set the
flag wrongly. The 003 `RUN_ERROR_CODES` (`TASK_TIMEOUT`, `RUN_STALLED`, `EXECUTOR_ERROR`) stay
in the table.

The message builders take only the values FR-006 allows: a relative path, a file reference,
field keys, a row number and counts. For example:
- `fileNotFound(ref)` gives "File not found: reports/a.csv";
- `parseError(ref, row, reason)` gives "reports/a.csv: row 4: wrong number of values".

Library error messages are **never** forwarded:
- csv-parse quotes field values;
- `JSON.parse` quotes input;
- Nodemailer quotes addresses.

Each adapter maps a library error to a fixed reason string.

Unexpected failures inside an executor are caught by the executor and rethrown as
`taskError("EXECUTOR_ERROR", "<type> failed unexpectedly (<error name or code>)")`. The
executor logs the original error's `name` and `code` (for example `ECONNRESET`), never its
message. So `ExecuteRun`'s `run.attempt_failed` never logs a raw error that might quote
payload data.

**Rejected**:
- Letting unclassified errors reach `runExecutorWithTimeout`: its X3 path stores
  `error.message` and logs `err`. Both can carry addresses or file content (SC-007).

---

## R4. Executor logging and correlation (FR-007, Constitution VI)

**Decision**: `ExecutionContext` gains `readonly logger: Logger`. This is the child logger
`ExecuteRun` already builds, bound with `scheduleId`, `runId`, `attempt`, `engine`,
`originCorrelationId` and `deliveryCorrelationId`. The attempt's `correlationId` comes from
the async-local scope. `runExecutorWithTimeout` passes the logger through.

Executors also take `Clock` for `durationMs`. They log exactly one `task.completed` (info)
or `task.failed` (warn) event, with `type`, `durationMs` and per-type counts. The fields are
listed in [contracts/logging.md](./contracts/logging.md).

The change is additive. `StubTaskExecutor` and `ScriptedExecutor` ignore the logger. The
003 contract suite's `context()` helper passes an `InMemoryLogger`.

**Rejected**:
- Injecting the root `Logger` into executors: their records would lack `scheduleId` and
  `engine`, which Constitution VI requires.

---

## R5. Sandboxed file access (FR-008–FR-010, FR-039, SC-003)

**Decision**: `LocalFileStore` in `infrastructure/src/files/` has one root per area: `files`
(`FILES_BASE_DIR`) and `uploads` (`UPLOADS_DIR`). Each root is passed through `realpath`
once, when the store is built. `open(location, { maxBytes?, signal })` works in this order:

1. Check `pathProblem` again (domain). If it fails, the result is `denied`, as defence in
   depth (FR-009).
2. Compute `candidate = path.resolve(root, relativePath)`. If it is not under `root + sep`,
   the result is `denied`.
3. Compute `real = fs.realpath(candidate)`:
   - `ENOENT` or `ENOTDIR` → `not_found`;
   - `EACCES` or `EPERM` → `denied`;
   - `ELOOP` → `denied`.
4. If `real` is not under the real root, the result is `denied`. This is the case of a link
   that leaves the area. Nothing has been opened yet.
5. Open `real` with `O_RDONLY | O_NOFOLLOW` (where the platform defines it), then check
   `fstat`:
   - not a regular file → `not_found`;
   - `size > maxBytes` → `too_large`;
   - `EACCES` on open → `denied`;
   - `EISDIR` → `not_found`.
6. Any other error is `io`. The executor maps it to `EXECUTOR_ERROR`, retryable.

On Windows (developer machines), path comparison is case-insensitive. The containers run
Linux.

**Residual risk** (documented): the path can be swapped between `realpath` and `open` (a
TOCTOU race). The areas are written only by operators (the read area) and by the api, with
files named by the system (the upload area). A caller cannot plant links, so this is accepted.

**Rejected**:
- A lexical check only: it misses links (FR-009).
- `openat2`/`RESOLVE_BENEATH`: Node does not expose it.

---

## R6. File read: streaming summary (FR-011, FR-012, SC-005, SC-009)

**Decision**: `FileStore.summarize(location, { encoding, previewChars }, signal)` returns
`{ sizeBytes, lineCount, sha256, preview }`. It does one streaming pass with a 64 KB
`highWaterMark` and the stream's `signal` option. In that pass it:
- feeds the raw bytes to `crypto.createHash("sha256")`;
- decodes the bytes with `StringDecoder(encoding)`, which uses Node's own `utf8`,
  `utf16le`, `latin1` and `ascii` (matching 002's enum exactly);
- passes the text to two domain helpers.

The helpers:
- `LineTally` counts `\n`. A non-empty file whose last character is not `\n` gets one more
  line, so `CRLF` counts once and an empty file gives 0.
- `PreviewCollector` keeps the first `previewChars` **Unicode code points**, so it never
  splits a surrogate pair.

Bytes that are invalid in the encoding become U+FFFD (Edge Cases). Memory use is one chunk
plus the preview. The executor adds `path` (as given) and `mimeType` (domain
`mediaTypeFor(path)`).

**Rejected**:
- Decoding in `application` with WHATWG `TextDecoder`: its `latin1` and `ascii` labels map to
  windows-1252, which differs from Node's encodings in 0x80–0x9F.
- Counting `0x0A` bytes: this is wrong for `utf16le`.

---

## R7. Import parsing (FR-019–FR-021, Edge Cases)

**Decision**: the `ImportParser` port has two implementations: `CsvJsonImportParser`
(infrastructure, which uses **csv-parse** `^7`) and `ScriptedImportParser` (application
testing double). The shared suite `describeImportParserContract` runs against both
(Constitution V). The first parsing task pins the csv-parse API with a spike test, because
7.x is new.

- **Bytes to text**: the parser receives the file's bytes and decodes them as strict UTF-8
  (`fatal: true`). Invalid UTF-8 is a `PARSE_ERROR` with the message "not valid UTF-8" (see
  "Open spec wording" below). A 0-byte file is a `PARSE_ERROR` with the message "file is
  empty".
- **CSV**: the parser options are:
  - `bom: true`;
  - `skip_empty_lines: true`;
  - `relax_column_count: true`, so that the adapter checks the column count itself and
    knows the exact data row;
  - `columns: false`;
  - `record_delimiter: ["\r\n", "\n", "\r"]` (added by the T066 spike: without it,
    csv-parse takes the first line ending it meets as the only one, so a file that mixes CRLF
    and LF yields wrong values).
  
  The first record is the header. An empty or repeated name is a `PARSE_ERROR` on the
  header, with the message "header: empty column name" or "header: repeated column name".
  Each data row must have as many values as the header, otherwise the error is
  "row N: wrong number of values". A csv-parse `CsvError` is mapped by its `code` to a fixed
  reason, such as "unclosed quote" or "invalid quote". Its message, which quotes values, is
  discarded. The row number is the number of data rows already emitted plus 1.
  The parser runs as an async iterator over 64 KB slices and checks the signal between
  slices (X4).
  All values are kept as strings.
- **JSON**: `JSON.parse` on the whole text, which is at most `MAX_UPLOAD_MB`. The top level
  must be an array, otherwise the error is "top level is not an array". Each item must be a
  non-null, non-array object, otherwise the error is "row N is not an object". The `JSON.parse`
  message is discarded and replaced with "not valid JSON".
- **Format**: the domain function `resolveImportFormat(requested, name, text)` decides the
  format (FR-019; User Story 4, scenario 9). The extension check is case-insensitive. For an
  upload, `name` is the original name stored with it. For a path entry, it is the path.

**Why csv-parse**: quoted values may hold commas and line breaks, `""` escapes a quote, a BOM
must be ignored, and line endings vary. A hand-written parser for all of that is about 120
lines of edge cases. csv-parse is the parser `docs/architecture.md` already names, and it
has no dependencies of its own.

- **Spike findings (T066, `csv-parse-api.unit.test.ts`, csv-parse 7.0.3)**: `parse(options)`
  is written to chunk by chunk and read with `for await`. The `CsvError` codes are
  `CSV_QUOTE_NOT_CLOSED` (unclosed quote), `INVALID_OPENING_QUOTE` (a quote inside an unquoted
  value) and `CSV_INVALID_CLOSING_QUOTE` (text after a closing quote). Their messages quote the
  input, as expected. The one difference from the plan is the `record_delimiter` option above.

**Contract (P1–P4)**:
- P1: a valid CSV or JSON input resolves to rows in order.
- P2: invalid input rejects with `ImportParseError` whose `reason` contains no input text.
- P3: an empty input rejects with the reason "file is empty".
- P4: an aborted signal rejects within 1 s.

**Rejected**:
- Lenient UTF-8 decoding: it would store U+FFFD in imported data without telling anyone.
- `papaparse`: it is aimed at browsers.

---

## R8. Import atomicity and retries (FR-018, FR-024, SC-004)

**Decision**:
- The executor processes the files in payload order, one at a time. It checks the signal
  between files. For each file it:
  1. resolves the file: by reference through `UploadedFileRepository.findByRef`, which gives
     `FILE_NOT_FOUND` when the reference is unknown, or else by path;
  2. reads it with `FileStore.readBytes(location, { maxBytes: MAX_UPLOAD_MB·2²⁰ })`;
  3. parses it.

  Each file ends as `imported` (with its rows held in memory) or `failed` (with its
  `TaskError`).
- After the last file, and only if at least one file was imported, the executor calls
  `ImportedRecordRepository.replaceForAttempt({ runId, attempt, rows }, signal)`.
- The Prisma adapter does all of the following in **one interactive transaction**:
  1. `SELECT pg_advisory_xact_lock(hashtextextended($runId, 4))`, which serialises the
     attempts of one run;
  2. if `max(attempt_no)` for the run is greater than `attempt`, return `superseded` and
     write nothing (a late finisher after stall recovery; Edge Cases);
  3. otherwise `DELETE` the run's rows, then insert the rows in chunks of 1 000;
  4. check `signal.aborted` just before commit, and throw to roll back if it is set.

  The transaction timeout is the import timeout ceiling (300 s), so Prisma's 5 s default
  never cuts a large import.
- `superseded` is not an error. The executor returns its report as usual, and `ExecuteRun`
  discards that late result anyway (003 FR-017).
- `UNIQUE(run_id, source_file, row_number)` is a database backstop for "exactly one copy of
  each row" (SC-004).

**Residual window**: the timeout can fire between the abort check and `COMMIT`, which is a
matter of milliseconds. The rows are then those of an attempt recorded as `TASK_TIMEOUT`. The
next attempt replaces them. If no attempt is left, the run is `failed` and its rows are those
of a single attempt, never a mix. This window is accepted and documented. Closing it would need
the rows and the run outcome in one transaction, across two aggregates. That is the
`UnitOfWork` that 002 research R6 deferred. The spec (FR-024) names this window.

**Memory**: rows are held until the end, bounded by 20 × `MAX_UPLOAD_MB` of text. That is
about 20 MB at SC-005's 1 MB files, and acceptable for a single-node demo.

**Rejected**:
- Staging rows per attempt with a "committed" flag: this needs an extra column, a cleanup
  job and filters on every read.
- Writing rows per file: this breaks "all at once or not at all".

---

## R9. Import run outcome (FR-022, FR-023)

**Decision**: the domain function `importOutcome(entries)` takes the per-file outcomes, in
payload order. It returns either:
- `{ kind: "success", result: { total, succeeded, failed, rowsImported, files } }`, when at
  least one file was imported; or
- `{ kind: "failure", error }`, when every file failed. The error has the first file's code,
  the message "All N files failed; first: <first file's message>", and is retryable if any
  file's failure was retryable.

Each `files[i]` is `{ ref, status, rows? , error? }`. `ref` is the reference or path exactly
as given, and `error` is `{ code, message }`.

---

## R10. Form fill is pure domain (FR-025–FR-028)

**Decision**: `packages/domain/src/forms/form-template.ts` holds the form rules:
- `checkFormData(template, data)` returns `{ missing: string[]; invalid: string[] }`. These
  are field keys in template order, plus placeholders that name no field.
- `fillTemplate(template, data)` walks the output:
  - a string that is exactly one placeholder becomes the value with its type kept, or
    `null` when there is no value;
  - an embedded placeholder becomes the value written as text (`String(n)`, `"true"` or
    `"false"`, a date string as is), or `""` when there is no value;
  - keys and non-string leaves are left unchanged.

`FormFillExecutor` (application) has no ports. It calls `checkFormData`, throws
`TEMPLATE_FIELD_MISSING` when `missing` is non-empty (the message also lists `invalid`), or
`TEMPLATE_FIELD_INVALID`, and otherwise returns `{ output }`.

The type rule duplicates `matchesFieldType` from contracts without zod. `date` is an ISO date
(`YYYY-MM-DD`) or an ISO date-time with an offset, the same grammar as `z.iso.date()` and
`z.iso.datetime({ offset: true })`. The api's shared payload catalogue test (002) is extended
so that domain and contracts agree on every catalogue value.

The message lists keys only and is clipped at 500 characters (FR-006). An output over 64 KB
already fails as `EXECUTOR_ERROR`, permanent, in `runExecutorWithTimeout` (003 X1).

**Rejected**: a `TemplateRenderer` port, as `docs/architecture.md` §4 proposes. There is no
external resource behind it, so a port would only add a file. This is recorded in R18.

---

## R11. Email via Nodemailer (FR-029–FR-033, FR-040, SC-006)

**Decision**:
- **Port**: `Mailer.send(message, signal)` resolves `{ messageId, accepted, rejected }` or
  rejects with `MailError { kind: "temporary" | "permanent", reason }`. `reason` is a fixed
  text, such as "connection refused" or "all recipients refused (5xx)".
- **Adapter**: `NodemailerMailer` uses an SMTP transport with:
  - `host` and `port` from config;
  - `pool: false`;
  - `secure: false`, with opportunistic STARTTLS left at the library default;
  - no auth;
  - `connectionTimeout`, `greetingTimeout` and `socketTimeout` of 10 s each.
- **Message**: the `from` address is `SMTP_FROM`. The message carries `to`, `cc`, `bcc` and
  `subject`. The body goes in `html` when `isHtml` is true, and in `text` otherwise.
  Nodemailer puts `bcc` in the envelope only, never in a header (User Story 3, scenario 3).
  The header `X-Run-Id: <runId>` is the same on every attempt (FR-033).
- **Result**: `messageId` is Nodemailer's `info.messageId`, the `Message-ID` header. This is
  the identifier Mailpit shows, and it is the `<…@…>` value in `docs/api-contract.md` §3.
  `accepted` and `rejected` are `info.accepted` and `info.rejected`, normalised to address
  strings.
- **Classification**, by the error's `code` and SMTP `responseCode`:

  | Situation | Kind → code |
  |---|---|
  | `ECONNECTION`, `ETIMEDOUT`, `ESOCKET`, `EDNS`, connection dropped, no `responseCode` | temporary → `MAIL_SEND_FAILED` |
  | `responseCode` 4xx (including `EENVELOPE` where any rejected recipient got 4xx) | temporary → `MAIL_SEND_FAILED` |
  | `responseCode` 5xx, or `EENVELOPE` where every recipient got 5xx | permanent → `MAIL_REJECTED` |
  | `EAUTH`, `EMESSAGE` or anything else | `EXECUTOR_ERROR` (retryable), by R3 |
  | Some recipients accepted | success, with the refused addresses in `rejected` |

- **Abort (X4)**: Nodemailer has no abort support. The adapter races `sendMail` against the
  signal and rejects with the abort reason within milliseconds. The socket ends at its own
  timeout. If the server still accepts the message, the duplicate can be recognised through
  `X-Run-Id` (FR-033; the spec accepts this).
- **No real delivery (FR-032)**:
  - outside `NODE_ENV=production`, the config rule allows `SMTP_HOST` to be only `localhost`,
    `127.0.0.1`, `::1` or `mailpit`;
  - compose pins `SMTP_HOST=mailpit` and `SMTP_PORT=1025` in `x-app-env`, which overrides
    `.env` the same way `DATABASE_URL` is pinned;
  - there are no SMTP auth variables, so no relay credentials exist anywhere.
- **Tests against Mailpit** (FR-040), on a Testcontainers `axllent/mailpit:v1.29`:
  - delivery, HTML vs text, `cc`/`bcc`: read back through Mailpit's REST API;
  - partial and total refusal: `MP_SMTP_ALLOWED_RECIPIENTS` (Mailpit answers 5xx for others);
  - a temporary refusal: Mailpit Chaos (`MP_ENABLE_CHAOS`, trigger code 451);
  - an unreachable server: a closed port.
  
  The exact Mailpit options are pinned by the first email task, as a spike.

- **Spike findings (T047, `mailpit-api.int.test.ts`, Mailpit v1.29.7, Nodemailer 10.6)**:
  - REST: `GET /api/v1/messages`, `GET /api/v1/message/{id}`, `GET /api/v1/message/{id}/headers`,
    `GET /api/v1/message/{id}/raw`, `DELETE /api/v1/messages` (answers plain text `ok`).
    Addresses come back as `{ Name, Address }`. `MessageID` is the `Message-ID` without `<>`.
  - `MP_SMTP_ALLOWED_RECIPIENTS` (a regular expression) answers `550` to other recipients.
    Partial refusal resolves with `info.rejected`. Refusing every recipient rejects with
    `EENVELOPE`, `responseCode` 550 and one `rejectedErrors` entry (550) per recipient.
  - Chaos: `MP_ENABLE_CHAOS=true`, then `PUT /api/v1/chaos` with
    `{ "Recipient": { "ErrorCode": 451, "Probability": 100 } }`. The send rejects with
    `EENVELOPE`, `responseCode` 451. A sender-level 451 is `EENVELOPE`/451 with no
    `rejectedErrors`. Both are temporary under the table above.
  - A closed port rejects with `ESOCKET` and no `responseCode` (temporary).
  - `info.accepted` lists `bcc` recipients too. **Difference from the plan**: Mailpit's API
    shows a `Bcc` header, because Mailpit records envelope-only recipients and prepends a `Bcc`
    header of its own (above its `Return-Path`/`Received` trace). The headers the client wrote
    have no `Bcc`. So "bcc absent from the headers" is checked on the raw message's
    client-written header block (`clientHeaders` in `mail/test-support.ts`), not on Mailpit's
    JSON.
  - Nodemailer 10 ships its own types: no `@types/nodemailer`.

**Dependencies**: `nodemailer` (^10, infrastructure), already named by the constitution.
`@types/nodemailer` is added as a devDependency only if the package ships no types (checked in
that spike).

**Open spec wording**: FR-030 says "the identifier the server gave the message". With SMTP,
the stable identifier is the `Message-ID` header, which the client generates. The plan
proposes this FR-030 wording: "`messageId`: the message's `Message-ID`". The behaviour is
unchanged.

---

## R12. Upload intake (FR-013–FR-017, SC-008)

**Decision**:
- **Route**: `POST /api/files`, multipart, field `files`, response `201`. The controller uses
  Nest's `FilesInterceptor("files", MAX_IMPORT_FILES, { dest, limits })` with:
  - `dest = <UPLOADS_DIR>/.incoming`;
  - `limits.fileSize = MAX_UPLOAD_MB·2²⁰`;
  - `limits.files = MAX_IMPORT_FILES`.

  multer comes with `@nestjs/platform-express`. Using `dest` means the api never imports
  `multer` directly, so there is no new direct dependency and no `@types/multer`. A small
  structural type describes the received files.

  `.incoming` is on the same file system as the upload area, so `rename` is atomic. It can
  never clash with a reference, because references start with `upl_`.
- **multer errors**: multer removes the files it stored when it fails. Nest turns its errors
  into `HttpException`s, keeping the multer `code` as `cause`. The exception filter gains one
  rule that maps by that code, with fixed messages:
  - `LIMIT_FILE_SIZE` → `413 PAYLOAD_TOO_LARGE`;
  - `LIMIT_FILE_COUNT`, `LIMIT_UNEXPECTED_FILE` (any other field) and the busboy errors →
    `400 VALIDATION_ERROR`;
  - an unsupported multipart content type → `400 VALIDATION_ERROR`.

  A request that is not multipart reaches the use case with no files → `400 VALIDATION_ERROR`.
- **`UploadFiles` use case** (application), with input `{ files: [{ tempId, originalName,
  declaredType, sizeBytes }] }`:
  1. No files, or more than the maximum → `InvalidUploadError` (`VALIDATION_ERROR`).
  2. Every file goes through the domain `UploadRules.check(name, declaredType, sizeBytes)`:
     - an extension outside `.csv`/`.json`/`.txt` (case-insensitive), or a declared type
       that contradicts the extension → `UnsupportedFileTypeError` (415);
     - too large → `UploadTooLargeError` (413), a backstop for multer.

     Every file is checked before anything is committed.
  3. If any file fails, `UploadStore.discard(all tempIds)` runs, then the error is thrown.
     Nothing is stored (FR-014).
  4. For each file, `ref = FileRefGenerator.next()`, then `UploadStore.commit(tempId, ref)`.
     This streams the temp file through SHA-256, renames it to `<UPLOADS_DIR>/<ref>` and
     makes it read-only (`0o444`, FR-017). It returns `{ sha256 }`.
  5. `UploadedFileRepository.insertMany(records)` writes all the rows in one statement. If
     that fails, `UploadStore.remove(refs)` runs (best effort) and the error is rethrown
     (`500`).
  6. The use case answers `{ files: [{ fileRef, originalName, sizeBytes, mimeType }] }` in
     upload order. `mimeType` is the canonical type for the extension, not the declared one
     (spec, Assumptions).
- **Declared-type compatibility**: a declared type is accepted when it is empty, generic
  (`application/octet-stream`) or in the extension's list:
  - `.csv`: `text/csv`, `application/csv`, `text/x-csv`, `application/vnd.ms-excel` (sent by
    Windows browsers), `text/plain`;
  - `.json`: `application/json`, `text/json`, `text/plain`;
  - `.txt`: `text/plain`.

  Parameters such as `; charset=utf-8` are ignored.
- **References**: `FileRefGenerator` is a port. Its adapter returns `upl_` followed by 32
  lowercase hex characters from `crypto.randomBytes(16)`, which is the contracts
  `FILE_REF_PATTERN` (002). That is 128 random bits (FR-016). UUID v7 is not used, because it
  carries a timestamp and only 74 random bits.
- **Original name**: control characters are stripped, the name is normalised to NFC and
  clipped to 255 characters. It is stored and echoed only. busboy decodes non-ASCII file names
  as latin1 by default, so the first upload task pins the multer and busboy option for UTF-8
  names with a spike test.
- **Spike findings (T078, `apps/api/test/multer-intake.e2e.test.ts`, multer 2.5, busboy 1.6)**:
  - `defParamCharset: "utf8"` in the interceptor options makes `khách-hàng.csv` arrive intact;
    without it the name is mangled.
  - Too large: Nest throws `PayloadTooLargeException` (413) with `cause.code`
    `LIMIT_FILE_SIZE`. Too many files: `BadRequestException` with `LIMIT_FILE_COUNT`. Another
    file field: `BadRequestException` with `LIMIT_UNEXPECTED_FILE`, and its message names the
    field, so the filter's fixed message is needed. Malformed multipart (busboy): a
    `BadRequestException` whose `cause` is an `Error` with no `code`.
  - multer removes the temp files it wrote on each of these errors.
  - A request with text fields only, or one that is not multipart, reaches the handler with no
    files (`undefined` when not multipart).
- **Leftovers**: a crash between multer's write and step 3 or 4 can leave a file in
  `.incoming`. Retention is out of scope (spec, Assumptions), so such files are not swept.
  This is noted in the README.

**Rejected**:
- Memory storage: up to 20 × 10 MB of buffers per request.
- Validating in multer's `fileFilter`: the error mapping is split, and the use-case rules are
  bypassed.

---

## R13. Configuration and startup checks (FR-034, FR-035)

**Decision**: six variables are added. They are listed in
[contracts/configuration.md](./contracts/configuration.md):
- `FILES_BASE_DIR` and `UPLOADS_DIR`: absolute paths;
- `MAX_UPLOAD_MB`: an integer from 1 to 100, default 10;
- `SMTP_HOST`, `SMTP_PORT` and `SMTP_FROM`.

Directory checks are I/O, not schema rules. `infrastructure/src/files/check-directories.ts`
runs in each composition root right after `loadConfigOrExit`, and before Nest boots. It
checks each directory the service needs, as `isDirectory`, plus `W_OK` on `UPLOADS_DIR` for
the api. A failure prints `Invalid configuration: UPLOADS_DIR: directory does not exist` and
exits with code 78, the same exit path as 001. The api's container `check-config.ts` entry
point runs the same check.

The api also creates `<UPLOADS_DIR>/.incoming` at startup.

---

## R14. Compose and sample files (FR-035)

**Decision**:
- **Read area**: the `files` named volume is replaced by a read-only bind mount,
  `./samples/files:/data/files:ro`, on the worker only, because the api never reads it. The
  read area then holds the committed samples, and the worker cannot write to it.
- **Samples**:
  - `hello.txt` (3 lines, UTF-8);
  - `latin1.txt` (ISO-8859-1);
  - `customers.csv` (header and 3 rows);
  - `orders.json` (2 objects);
  - `broken.csv` (one bad row);
  - `nested/notes.txt`.
- **Upload area**: the `uploads` named volume stays shared by api and worker. Both Dockerfiles
  run `mkdir -p /data/uploads && chown node:node /data/uploads` before `USER node`. A new
  named volume copies that ownership, so the non-root api can write to it.
- **SMTP**: `x-app-env` pins `SMTP_HOST: mailpit` and `SMTP_PORT: "1025"`, and both services
  depend on `mailpit`. The worker needs it to send mail. The api's readiness does not check it
  (spec, Assumptions).
- **Local dev**: `FILES_BASE_DIR` and `UPLOADS_DIR` default to the container paths. For
  `pnpm dev`, `.env.example` explains how to point them at absolute paths, for example
  `<repo>/samples/files` and `<repo>/.data/uploads`. `/.data` is added to `.gitignore`.

---

## R15. HTTP contract additions (FR-036)

**Decision**:
- `packages/contracts/src/files.ts` holds:
  - `UPLOAD_FIELD = "files"`;
  - `UploadedFileSchema`;
  - `UploadFilesResponseSchema`;
  - `ALLOWED_UPLOAD_EXTENSIONS`.
- `packages/contracts/src/schedules/results.ts` holds the four result schemas, the
  `RunErrorCode` enum (the FR-005 table plus `RUN_STALLED`) and `TaskResultSchemas`. They are
  used **for documentation**, in OpenAPI and the README. The runs response keeps
  `result: z.json()`, so its shape is unchanged (FR-036).
- The `ErrorCode` enum gains `UNSUPPORTED_FILE_TYPE`. `PAYLOAD_TOO_LARGE` already exists.
- `DOMAIN_ERROR_STATUS_MAP` gains `UNSUPPORTED_FILE_TYPE: 415` and `PAYLOAD_TOO_LARGE: 413`.
- OpenAPI documents:
  - `POST /api/files` (`multipart/form-data`, `files` array of binary), with responses
    `201`, `400`, `413`, `415`;
  - the per-type result schemas, as named components referenced from the run item's
    `result` description;
  - the run-level error catalogue, as a described enum.

---

## R16. Executor registry and the stub (FR-001)

**Decision**: the worker's `ExecutionModule` builds a `MapTaskExecutorRegistry` from the four
real executors. `StubTaskExecutor` is no longer wired in any composition root.

The class and its tests stay, because they are still used:
- `worker-shutdown.e2e.test.ts` uses the stub;
- its contract test is the reference run of the 003 executor suite.

Deleting it would mean rewriting tests (a CLAUDE.md guardrail) for no gain. Its doc comment
is updated to "test and reference stand-in".

The worker e2e harness keeps its `executors` override, and its **default stays the stub
registry**. 003's `execution-flows.e2e.test.ts` asserts the stub's result, so a different
default would mean rewriting that test (a CLAUDE.md guardrail). The harness gains a
`realExecutors: true` option, which the 004 e2e tests use. It builds the production registry
over a temporary read area, a temporary upload area and a Mailpit container. FR-001 is
checked on the production wiring itself, by a worker unit test that resolves
`TASK_EXECUTORS` from `ExecutionModule` and finds no `StubTaskExecutor`.

---

## R17. Test strategy (FR-037–FR-041, SC-001–SC-009)

| Level | What | Where |
|---|---|---|
| Domain unit | Error catalogue; views; `LineTally` and `PreviewCollector` (empty, no final break, CRLF, surrogate pairs); `resolveImportFormat`; `importOutcome`; `checkFormData` and `fillTemplate` (US2 scenarios 1–5, dates, repeats, depth); `UploadRules`; `mediaTypeFor` | `packages/domain` |
| Application unit | Each executor with in-memory ports and `FakeClock`, covering every code it can produce (FR-037). `UploadFiles` covers all-or-nothing, rollback on repository failure and order. Log events are checked with marker values (SC-007) | `packages/application` |
| Contract (in-memory) | `FileStore`, `UploadStore`, `ImportedRecordRepository`, `UploadedFileRepository` and `Mailer` suites against the in-memory doubles; the 003 `TaskExecutor` suite against each real executor with in-memory ports, including X4 with a blocking `FileStore` or `Mailer` | `packages/application` |
| Infrastructure unit | `CsvJsonImportParser` (every CSV/JSON edge case, messages never quote values), SMTP error classification, config rules (SMTP host guard) | `packages/infrastructure` |
| Integration | `LocalFileStore` and `LocalUploadStore` against a real temp directory: traversal, links out (skipped where the OS cannot create links), missing file, directory, permission (POSIX only), 10 MB summary under 10 s (SC-005). Prisma repositories (contracts plus the advisory-lock or superseded race). `NodemailerMailer` against Mailpit (FR-040). Migration 0003 | `packages/infrastructure` (Testcontainers) |
| E2E api | `POST /api/files`: success, too large, bad extension, contradicting type, no files, too many files, other field; nothing stored on refusal (SC-008) | `apps/api/test` |
| E2E worker | Both engines: create → run → success for each type (FR-041), an import with mixed files, a permanent failure after one attempt, `MAIL_SEND_FAILED` then success after Mailpit is back, an import retried after a timeout leaving one copy of the rows (SC-004) | `apps/worker/test` |

Integration and e2e files stay within the parallelism cap of 4 files (project memory).

---

## R18. Reference-doc deviations (CLAUDE.md: say why)

| Reference note | This plan | Why |
|---|---|---|
| `docs/architecture.md` §4: a `TemplateRenderer` port | Pure domain functions | No external resource (R10) |
| §4: a `FileParser` port | `ImportParser` (CSV and JSON, format resolved in domain) | Same idea, named for its only use |
| §4: `FileStorage` | `FileStore` (reads) and `UploadStore` (writes) | The api and the worker need disjoint halves |
| §5 `uploaded_files.stored_path` | Dropped. The stored name **is** the reference | FR-016. One fewer column that could disagree |
| §5 `imported_records` | Gains `attempt_no` and `dataset`, plus `UNIQUE(run_id, source_file, row_number)`. `id` is a `bigint` identity | FR-021, FR-024, SC-004. Rows are not domain entities |
| `docs/api-contract.md` §5 | Adds `MAIL_REJECTED` and `FILE_TOO_LARGE` (spec, Assumptions), plus the file-read result shape and `POST /api/files` errors | Spec requires it |
| §8 `FILES_BASE_DIR` as a shared volume | A read-only bind mount of `samples/files` | FR-035 sample files, least privilege |

A task updates `docs/architecture.md` and `docs/api-contract.md` with these changes.

---

## Dependencies

| Package | Where | Kind | Reason |
|---|---|---|---|
| `csv-parse` ^7 | `packages/infrastructure` | runtime | RFC 4180 CSV with quotes, multi-line values and BOM (R7) |
| `nodemailer` ^10 | `packages/infrastructure` | runtime | SMTP, named by the constitution (R11) |
| `@types/nodemailer` | — | not added | nodemailer 10.6.3 ships its own declarations beside `dist/*.js`, and they resolve under the repo's TS settings (checked in T003) |
| multer (existing, transitive) | via `@nestjs/platform-express` | — | Not imported directly (R12) |

Nothing is added to `domain` or `application`.

---

## Open spec wording (propose, do not change silently)

1. **FR-030**: "`messageId`: the message identifier the server gave" should become
   "`messageId`: the message's `Message-ID`" (R11). **Applied 2026-12-05** (FR-030 and
   User Story 3).
2. **FR-019 / Edge Cases**: add "a file that is not valid UTF-8 fails with `PARSE_ERROR`"
   (R7). **Applied 2026-12-05** (FR-019 and the Edge Cases "Encoding" bullet).

Both are wording only. Neither changes any acceptance scenario. The user approved them on
2026-12-05, together with the `/speckit-analyze` remediation, which also reworded FR-004,
FR-005 and FR-024.
