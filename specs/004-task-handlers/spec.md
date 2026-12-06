# Feature Specification: Task Handlers

**Feature Branch**: `004-task-handlers`

**Created**: 2026-12-05

**Status**: Draft

**Input**: User description: "Implement the four task types — file read, multi-file import with upload, form fill from a JSON template, and email — as executors behind ports, with clear retryable vs permanent errors and the result shapes in docs/api-contract.md. Use docs/requirements.md as background; it is reference material, not a spec. List any assumption you take from it explicitly."

## Overview

Feature 002 lets callers create and push schedules of four task types, and validates each
type's payload. Feature 003 runs those schedules on time with retries, timeouts and
recovery. But a stub stands in for the actual work, so every run "succeeds" without doing
anything. This feature replaces the stub with the real behaviour of each task type:

- **File read**: read one file from the read area and record a summary of it.
- **File import**: take several files, uploaded beforehand or already in the read area. Parse
  each one as CSV or JSON, store its rows, and report which files were imported and which
  failed.
- **Form fill**: fill a JSON template with the supplied data and record the filled output.
- **Email**: send a message to the given recipients and record what the mail server
  accepted.

The feature also adds the **file upload** entry point that import tasks use to get files
into the system.

Every failure is classified the same way for all four types:

- **Retryable**: the problem may go away by itself, for example the mail server is
  unreachable. 003's retry rules then apply.
- **Permanent**: retrying cannot help, for example the file does not exist. The run fails at
  once.

Each failure carries a stable error code that operators can see on the attempt.

Who benefits:

- **Operators and integrators** get tasks that actually do their work. They see a
  result for each run in a fixed, documented shape, or an error code that tells them whether
  to fix the input or wait for the system to retry.
- **Integrators** can upload files once and import them on a schedule.
- **Maintainers** can test each task type in isolation, because every external resource
  (files, mail, stored records) is reached through a replaceable boundary.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Read a file on schedule (Priority: P1)

An operator schedules a file-read task for a file in the shared read area. When the run
executes, the system opens the file and records a summary:

- the path;
- the size;
- the content type;
- the number of lines;
- a fingerprint of the content;
- a preview of the first characters, in the requested text encoding.

If the file is missing or the path tries to leave the read area, the run fails at once with
a code that says so. It is not retried.

**Why this priority**: this is the simplest real task. It also sets up the file-access
safety rules that the import task reuses. Delivering it alone already turns 003's stub into
a useful tool.

**Independent Test**: put a known file in the read area and schedule a file-read task due in
a few seconds. Check that the run's result matches the file's real size, line count and
fingerprint, and that the preview is its first characters. Schedule a second task for a
missing file and check that it fails after one attempt with `FILE_NOT_FOUND`.

**Acceptance Scenarios**:

1. **Given** a 3-line UTF-8 text file in the read area, **When** a file-read run for it
   executes, **Then** the run is `success`. Its result gives the relative path, the size in
   bytes, a content type based on the file extension, a line count of 3, the content
   fingerprint and a preview of at most the requested number of characters.
2. **Given** a payload asking for a 10-character preview of a longer file, **When** the run
   executes, **Then** the preview holds exactly the first 10 characters.
3. **Given** a file encoded in `latin1` and a payload asking for `latin1`, **When** the run
   executes, **Then** the preview shows the characters correctly decoded.
4. **Given** a path to a file that does not exist, **When** the run executes, **Then** the
   attempt fails with `FILE_NOT_FOUND`. It is not retried, and the run is `failed` after one
   attempt.
5. **Given** a path that names a directory, **When** the run executes, **Then** it fails
   with `FILE_NOT_FOUND`, not retried.
6. **Given** a path inside the read area that is a link pointing outside it, **When** the run
   executes, **Then** it fails with `FILE_ACCESS_DENIED`, not retried, and nothing outside
   the read area is read.
7. **Given** a large file and a schedule timeout too short to read it, **When** the timeout
   passes, **Then** reading stops and the attempt is recorded as `TASK_TIMEOUT` (retryable,
   003).

---

### User Story 2 - Fill a form from a JSON template (Priority: P2)

An integrator pushes a form-fill task. The task contains a template (field definitions and
an output shape with `{{key}}` placeholders) and the data to fill it with. When the run
executes, the system:

- puts each field's value into the output;
- applies defaults for optional fields;
- keeps numbers, booleans and dates as their own types where a placeholder stands alone.

The filled output is stored as the run's result.

**Why this priority**: form fill needs no files or mail server, so it is the cheapest
type to deliver and verify. Its output can be checked exactly against the template.

**Independent Test**: push a form-fill task due in a few seconds, with an invoice-like
template and data that leaves out an optional field that has a default. Check that the run's
result equals the expected output exactly, including value types and the default.

**Acceptance Scenarios**:

1. **Given** a template with fields `name` (text, required), `amount` (number, required) and
   `currency` (text, optional, default `VND`), the output
   `{ "customer": "{{name}}", "invoice": { "total": "{{amount}}", "currency": "{{currency}}" } }`
   and data `{ "name": "Nguyen Van A", "amount": 150000 }`, **When** the run executes,
   **Then** the result is
   `{ "output": { "customer": "Nguyen Van A", "invoice": { "total": 150000, "currency": "VND" } } }`.
   `total` is a number, not text.
2. **Given** an output string with text around a placeholder, such as
   `"Dear {{name}}, you owe {{amount}}"`, **When** the run executes, **Then** each placeholder
   is replaced by its value written as text, and the rest of the string is kept.
3. **Given** an optional field with no default and no value in the data, **When** the run
   executes, **Then** a placeholder that is the whole string becomes `null`, and a
   placeholder inside a longer string becomes empty text.
4. **Given** a stored form-fill task whose data no longer satisfies its template, **When**
   the run executes, **Then** it fails with `TEMPLATE_FIELD_MISSING` or
   `TEMPLATE_FIELD_INVALID` and is not retried. The error message names every offending
   field by its key, and never contains the supplied values. (Creation already refuses such
   payloads (002), so this is a safety check.)
5. **Given** a placeholder that appears in an object key of the output, **When** the run
   executes, **Then** the key is left unchanged. Only string values are filled.

---

### User Story 3 - Send an email on schedule (Priority: P3)

An operator schedules a weekday-morning email with a subject, a body (plain text or HTML)
and recipients in `to`, `cc` and `bcc`. When each run executes, the system sends the message
through the configured mail server. It records the message's identifier (its `Message-ID`),
plus which recipients were accepted and which were rejected. If the mail server cannot be
reached, the attempt fails with a retryable error and 003 retries it. If the server refuses
the message for good, the run fails at once.

**Why this priority**: email is the most visible task type for a demonstration. It needs
the local mail-capture service, which the stack already runs (001).

**Independent Test**: schedule an email due in a few seconds and open the local
mail-capture inbox. Check that exactly one message arrived, with the given subject, body,
format and recipients. Check that the run's result shows the message's `Message-ID`
and the accepted recipients.

**Acceptance Scenarios**:

1. **Given** an email task with two `to` recipients, one `cc` and an HTML body, **When**
   the run executes, **Then** exactly one message is captured with those recipients, that
   subject and an HTML body. The run is `success`, with result
   `{ messageId, accepted: [3 addresses], rejected: [] }`.
2. **Given** a plain-text email (`isHtml` false or omitted), **When** it is sent, **Then** the
   captured message has a plain-text body.
3. **Given** `bcc` recipients, **When** the message is captured, **Then** they receive it but
   do not appear in the message's visible headers.
4. **Given** the mail server is unreachable, **When** the run executes, **Then** the attempt
   fails with `MAIL_SEND_FAILED` (retryable). A retry is planned under 003's rules, and
   once the server is back a later attempt sends the message.
5. **Given** the mail server accepts some recipients and refuses others, **When** the run
   executes, **Then** the run is `success`. The refused addresses are listed under
   `rejected`.
6. **Given** the mail server refuses every recipient, or refuses the message itself for
   good, **When** the run executes, **Then** the attempt fails with `MAIL_REJECTED`. It is
   not retried.
7. **Given** a schedule whose email takes longer than its timeout to send, **When** the
   timeout passes, **Then** sending is abandoned and the attempt is recorded as
   `TASK_TIMEOUT`.

---

### User Story 4 - Upload files and import them (Priority: P4)

An integrator uploads one or more CSV or JSON files and gets back a reference for each. They
then create a file-import task that lists those references, files already in the read area,
or both. They can also give an optional dataset label. When the run executes, the system
parses each file independently and stores its rows. It reports, file by file, which were
imported and how many rows each gave, and which failed and why. The run succeeds if at least
one file was imported. It fails only when every file fails.

**Why this priority**: import is the largest type. It needs the upload entry point, a
store for imported rows and per-file reporting. It builds on the file-access rules of
User Story 1.

**Independent Test**: upload a valid CSV, a valid JSON file and a malformed CSV, then
create an import task for the three references. Check:

- the run is `success`;
- the report shows 2 imported files and 1 failed with `PARSE_ERROR`;
- the row counts match the files;
- the stored rows can be found by run, with their source file and row number.

**Acceptance Scenarios**:

1. **Given** two valid CSV or JSON files in one upload request, **When** they are uploaded,
   **Then** the response lists, for each file, a reference, its original name, its size and
   its content type. The files are stored in the upload area.
2. **Given** an upload with a file over the size limit, **When** it is sent, **Then** it
   is refused with `PAYLOAD_TOO_LARGE` and no file from that request is stored.
3. **Given** an upload with a file whose extension is not allowed (for example `.exe`), or
   whose declared content type contradicts its extension, **When** it is sent, **Then** it
   is refused with `UNSUPPORTED_FILE_TYPE` and nothing is stored.
4. **Given** an upload with no files, or more files than the configured maximum, **When**
   it is sent, **Then** it is refused with `VALIDATION_ERROR` and nothing is stored.
5. **Given** an import task for a valid CSV (header row and 3 data rows), a valid JSON file
   (an array of 2 objects) and a CSV with a broken row, **When** the run executes, **Then**:
   - the run is `success`;
   - its result is `{ total: 3, succeeded: 2, failed: 1, rowsImported: 5, files: [...] }`;
   - each file entry gives the reference or path as given and its status;
   - imported files also give their row count;
   - the failed file also gives `PARSE_ERROR` and a message naming the first bad row;
   - none of the broken file's rows are stored.
6. **Given** an import task where every file fails, **When** the run executes, **Then** the
   run fails with the error of the first file in payload order, and the message gives the
   number of failed files. It is not retried unless one of the file failures was retryable.
7. **Given** an import task that references an unknown upload reference, **When** the run
   executes, **Then** that file is reported as failed with `FILE_NOT_FOUND`.
8. **Given** an import run whose first attempt timed out and was retried, **When** the
   second attempt succeeds, **Then** the stored rows for the run are exactly the rows of
   that attempt, with no duplicates or leftovers from the first.
9. **Given** an import with `format: "auto"`, **When** files ending in `.csv` and `.json`
   are imported, **Then** each is parsed by its extension. A file with any other extension
   is parsed as JSON if its first non-blank character is `[`, and as CSV otherwise.

---

### Edge Cases

- **Empty file read**: a 0-byte file gives size 0, line count 0 and an empty preview. The
  run is `success`.
- **Line count without a final line break**: a last line with no line break after it still
  counts as a line.
- **Bytes invalid in the requested encoding**: the preview shows replacement characters.
  This is not an error.
- **File removed between scheduling and the run**: `FILE_NOT_FOUND` at run time. Existence
  is checked only at run time (002).
- **File without read permission inside the read area**: `FILE_ACCESS_DENIED`, not retried.
- **Unexpected input/output error while reading** (for example the storage is briefly
  unavailable): `EXECUTOR_ERROR`, retryable (003 FR-016).
- **Empty file in an import**: a file with no content at all fails with `PARSE_ERROR`. A CSV
  with only a header row, or a JSON file holding `[]`, is imported with 0 rows and counts as
  succeeded.
- **CSV rules**: values are separated by commas, may be quoted, and quoted values may hold
  commas and line breaks.
  - A row with a different number of values than the header is a parse error.
  - Blank lines are skipped.
  - A leading byte-order mark is ignored.
  - A header with an empty or repeated column name is a parse error.
  - All values are stored as text.
- **JSON rules**: the file MUST hold an array of objects. Each object is one row and keeps
  its value types. Anything else (a single object, an array containing non-objects,
  malformed JSON) is a parse error.
- **Encoding**: import files are read as UTF-8. A file that is not valid UTF-8 is a parse
  error. Its bytes are never stored with replacement characters.
- **Import file over the size limit**: a file referenced by path that is larger than the
  upload size limit fails with `FILE_TOO_LARGE`, not retried. Uploaded files can never be
  over the limit.
- **Same upload in several imports**: allowed. Uploaded files are never changed, and each
  run stores its own rows.
- **Import timeout part-way**: no rows from the timed-out attempt are stored, except in the
  commit window FR-024 describes.
- **A late finisher after stall recovery** (003): if an abandoned attempt finishes its
  import after a retry already stored rows, the stored rows are still those of a single
  attempt, never a mix of the two.
- **Email sent but the result not recorded** (worker crash right after sending): the run is
  recovered and retried (003), so the message may be sent twice. Every message of the same
  run carries the same run identifier, so duplicates can be recognised (FR-033).
- **Form-fill output too large**: an output over 003's result size limit (64 KB) fails as
  `EXECUTOR_ERROR`, permanent (003 contract X1).
- **Nested placeholders and repeated keys**: a placeholder may appear any number of times,
  at any depth, in arrays and objects. Text that only looks like a placeholder but names no
  field cannot be stored (002 refuses it). At run time it counts as a missing field.
- **Date fields**: a date value is kept and output as an ISO-8601 text value. Where a
  placeholder stands alone, it is output as that text.
- **Stop signal while waiting on the mail server or the file system**: the work is abandoned
  within 1 second of the stop request (003 contract X4).

## Requirements *(mandatory)*

### Functional Requirements

**General**

- **FR-001**: The running worker MUST use a real executor for each of the four task types
  (file read, file import, form fill, email). The stub executor (003 FR-031) MUST no longer
  serve any task type in the running system. Tests may still use the scriptable executor.
- **FR-002**: Each executor MUST reach files, stored import rows and the mail server only
  through replaceable boundaries. Each executor MUST be testable on its own with stand-ins
  for those boundaries.
- **FR-003**: Each executor MUST meet the executor obligations of 003 and pass the shared
  executor contract suite:
  - results are JSON of at most 64 KB;
  - classified failures carry a code, a message of at most 500 characters and a retryable
    flag;
  - it stops within 1 second of the stop signal;
  - it is safe to run again for the same run;
  - it never logs the payload.
- **FR-004**: Every failure an executor reports MUST use one of the codes in the error
  catalogue (FR-005), with the retryable flag stated there. Any other failure MUST be
  recorded as `EXECUTOR_ERROR`, retryable (003 FR-016). A result over 64 KB is the one
  permanent `EXECUTOR_ERROR` (003 contract X1).
- **FR-005**: The error catalogue for task execution is:

  | Code | Retryable | Meaning |
  |---|---|---|
  | `FILE_NOT_FOUND` | no | The path or upload reference does not name an existing regular file |
  | `FILE_ACCESS_DENIED` | no | The file is outside the allowed area (including through a link), or cannot be opened for lack of permission |
  | `FILE_TOO_LARGE` | no | An import file given by path is larger than the upload size limit |
  | `PARSE_ERROR` | no | An import file is not valid CSV or JSON as defined in Edge Cases |
  | `TEMPLATE_FIELD_MISSING` | no | A required form field has no value and no default, or a placeholder names no field |
  | `TEMPLATE_FIELD_INVALID` | no | A form field value does not match its type |
  | `MAIL_SEND_FAILED` | yes | The mail server could not be reached, or refused for a temporary reason |
  | `MAIL_REJECTED` | no | The mail server refused the message, or every recipient, for good |
  | `EXECUTOR_ERROR` | yes (no when the result is over 64 KB, 003 contract X1) | Any unexpected failure (003) |
  | `TASK_TIMEOUT` | yes | The attempt ran past its timeout (003, unchanged) |

- **FR-006**: Error messages MUST say what went wrong in terms an operator can act on. They
  MUST NOT contain file contents, form values, email bodies or email addresses. They MAY
  name a relative path, an upload reference, a form field key, a row number and counts.
- **FR-007**: Each executor MUST log one structured event when it completes and one when it
  fails, with the run's correlation fields (003). These events carry only counts, sizes,
  codes and durations, never payload content.

**File access (shared by file read and file import)**

- **FR-008**: Files given by path MUST be read only from the configured read area.
  Uploaded files MUST be stored in, and read from, only the configured upload area.
- **FR-009**: A path MUST be resolved inside its area before it is opened. If the resolved
  target, including where any link leads, lies outside the area, access MUST be refused
  with `FILE_ACCESS_DENIED` without reading anything. 002 already refuses absolute paths and
  `..` segments at creation. This rule also covers links and anything that reached storage
  some other way.
- **FR-010**: A target that is missing, or is not a regular file (for example a directory),
  MUST be reported as `FILE_NOT_FOUND`.

**File read**

- **FR-011**: A successful file-read run MUST store the result
  `{ path, sizeBytes, mimeType, lineCount, sha256, preview }`:
  - `path`: the relative path as given;
  - `sizeBytes`: the file size in bytes;
  - `mimeType`: the content type from the file extension, `application/octet-stream` when
    unknown;
  - `lineCount`: the number of lines, where a final line without a line break counts and an
    empty file has 0;
  - `sha256`: the hex SHA-256 fingerprint of the raw bytes;
  - `preview`: the first `previewChars` characters (default 500), decoded with the requested
    encoding (default `utf8`).
- **FR-012**: The size, line count and fingerprint MUST cover the whole file, without
  loading the whole file into memory at once. The read MUST stop promptly on the stop
  signal.

**File upload**

- **FR-013**: The system MUST offer an upload entry point that takes 1 to the configured
  maximum number of files (default 20) in one request. Each file is at most the configured
  size limit (default 10 MB) and has one of the extensions `.csv`, `.json`, `.txt`.
- **FR-014**: Uploads are all-or-nothing. If any file in the request breaks a rule, no file
  from that request is stored:
  - too large → `PAYLOAD_TOO_LARGE`;
  - extension not allowed, or a declared content type that contradicts the extension →
    `UNSUPPORTED_FILE_TYPE`;
  - no files, too many files, or files sent under any other field → `VALIDATION_ERROR`.
  A generic declared content type (such as "binary data") does not contradict an allowed
  extension.
- **FR-015**: For each stored file, the system MUST keep its original name, its size, its
  content type, its SHA-256 fingerprint and when it was uploaded. It MUST answer with
  `{ files: [{ fileRef, originalName, sizeBytes, mimeType }] }`, in upload order.
- **FR-016**: A file reference MUST be opaque and unguessable from the file name. The
  stored file name MUST NOT come from the original name, so an uploaded name can never
  choose where the file lands.
- **FR-017**: Uploaded files MUST be immutable once stored, and usable by any number of
  import tasks.

**File import**

- **FR-018**: Each file in an import task MUST be processed independently. One file's
  failure MUST NOT stop the others.
- **FR-019**: The format of each file MUST be:
  - `csv` or `json` when the payload says so;
  - with `auto` (the default): by extension (`.csv`, `.json`), otherwise by content as in
    User Story 4, scenario 9.
  Files MUST be read as UTF-8. A file that is not valid UTF-8 fails with `PARSE_ERROR`.
- **FR-020**: A file is imported whole or not at all. Any malformed row makes the whole file
  fail with `PARSE_ERROR`, and the message names the first bad row number.
- **FR-021**: Each imported row MUST be stored with:
  - the run it belongs to;
  - the file it came from (its reference or path);
  - its row number (1-based, counting data rows only);
  - the dataset label when given;
  - its data (column name → text for CSV, the object as-is for JSON).
- **FR-022**: A successful import run MUST store the result
  `{ total, succeeded, failed, rowsImported, files: [{ ref, status, rows?, error? }] }`:
  - `ref`: the upload reference or path, exactly as given;
  - `status`: `imported` or `failed`;
  - `rows`: present for imported files;
  - `error` (`{ code, message }`): present for failed files.
  `files` keeps the payload's order.
- **FR-023**: The run MUST succeed when at least one file is imported, even if others
  failed; no retry follows. When every file fails:
  - the run's error code is that of the first file in payload order;
  - the message gives how many files failed;
  - the error is retryable only if at least one file's failure was retryable.
- **FR-024**: The rows of one attempt MUST be stored all at once, after every file is
  processed, or not at all. Storing them MUST replace any rows an earlier attempt of the
  same run stored. A run therefore never holds rows from two attempts. A failed attempt adds
  no rows. A timed-out attempt adds no rows, unless the timeout fires while its rows are being
  committed. The next attempt then replaces them, and the rows still come from a single
  attempt.

**Form fill**

- **FR-025**: The form-fill executor MUST check the data against the template again before
  filling:
  - each required field without a default has a value;
  - each value matches its field's type;
  - each placeholder names a defined field.
  It MUST report every problem together. Missing fields and unknown placeholders give
  `TEMPLATE_FIELD_MISSING`. Values of the wrong type give `TEMPLATE_FIELD_INVALID`. When
  both kinds occur, the code is `TEMPLATE_FIELD_MISSING` and the message lists both.
- **FR-026**: Filling MUST walk the whole output (objects, arrays and nested values) and
  replace placeholders in string values only:
  - a string that is exactly one placeholder becomes the field's value with its type kept
    (`null` when there is no value);
  - placeholders inside longer strings are replaced by the value written as text (empty
    text when there is no value);
  - object keys and non-string values are left unchanged.
- **FR-027**: A field's value MUST be the supplied value or, when it is absent, the field's
  default. Supplied values win.
- **FR-028**: A successful form-fill run MUST store the result `{ output }`, the filled
  output.

**Email**

- **FR-029**: The email executor MUST send exactly one message per attempt, through the
  configured mail server, from the configured sender address. The message carries the
  payload's `to`, `cc` and `bcc` recipients, subject and body. The body is sent as HTML when
  `isHtml` is true, and as plain text otherwise.
- **FR-030**: A successful email run MUST store the result `{ messageId, accepted, rejected }`:
  - `messageId`: the message's `Message-ID` header, the identifier the mail-capture inbox
    shows;
  - `accepted` and `rejected`: the addresses the mail server accepted and refused.
- **FR-031**: Failure classification:
  - the server cannot be reached, the connection drops, or it refuses for a temporary
    reason → `MAIL_SEND_FAILED`, retryable;
  - it refuses the message or all recipients for good → `MAIL_REJECTED`, permanent;
  - some recipients accepted → success.
- **FR-032**: In development, tests and the composed stack, the only configured mail server
  MUST be the local capture service. No setting in those environments may lead to real
  delivery (Constitution VII).
- **FR-033**: Every message MUST carry the run's identifier in a header, the same on every
  attempt, so that a duplicate send after a crash can be recognised.

**Configuration and running stack**

- **FR-034**: The new settings MUST be validated at startup with the existing rules
  (invalid → the process stops with a clear error). They are:
  - the read area;
  - the upload area;
  - the upload size limit;
  - the mail server host and port;
  - the sender address.
  The api needs the upload area, the size limit and the existing file-count limit. The
  worker needs both areas, the limits and the mail settings. The areas MUST exist when the
  process starts. The upload area MUST be writable by the api.
- **FR-035**: The composed stack MUST share the upload area between the api and the worker.
  It MUST provide a read area holding a few sample files, so that every task type can be
  demonstrated with `docker compose up --build`.
- **FR-036**: The api's documentation (OpenAPI), the README and the API collection MUST
  describe:
  - the upload entry point and its errors;
  - the result shape of each task type;
  - the run-level error catalogue.
  The runs view (002) MUST show each run's result as stored. Its response shape is
  unchanged.

**Testing**

- **FR-037**: Each executor MUST have unit tests with stand-ins for its boundaries, covering
  its success result and every error code it can produce.
- **FR-038**: Each boundary with more than one implementation (for example the stored
  import rows: in memory and real) MUST have one contract suite run against all of them.
- **FR-039**: The real file-access boundary MUST be tested against a real directory for:
  - traversal;
  - links leading out of the area;
  - missing files;
  - directories;
  - permission errors where the platform allows it.
- **FR-040**: The real email boundary MUST be tested against the local capture service:
  delivery, HTML vs text, cc and bcc, an unreachable server and a permanent refusal.
- **FR-041**: End-to-end tests MUST cover create → run → success for each task type, with
  both engines. They MUST also cover the upload entry point's success and refusal cases,
  and an import with mixed good and bad files.

### Key Entities *(include if feature involves data)*

- **Uploaded File**: a file received through the upload entry point. It has:
  - an opaque reference;
  - its original name;
  - its size;
  - its content type;
  - its content fingerprint;
  - its upload time.
  It is immutable, and import tasks refer to it by reference.
- **Imported Record**: one row stored by a file-import run. It has:
  - the run it belongs to;
  - its source file (reference or path);
  - its row number;
  - an optional dataset label;
  - its data.
  The records of a run always come from a single attempt.
- **Task Result** (per type, stored on the run, 003): the file summary, the import report,
  the filled output, or the send receipt (FR-011, FR-022, FR-028, FR-030).
- **Task Error** (003): code, message and retryable flag. The codes come from the catalogue
  in FR-005.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For each of the four task types, a task created with valid input and working
  dependencies ends `success` on its first attempt in 100% of test cases. Its result has
  exactly the documented shape.
- **SC-002**: 100% of the failure cases in the error catalogue end with the documented
  code. Permanent ones end `failed` after exactly one attempt. Retryable ones are retried up
  to the schedule's limit.
- **SC-003**: Across all traversal, absolute-path and link tests, 0 bytes are read from or
  written to locations outside the read and upload areas.
- **SC-004**: An import of 20 files with a known mix of good and bad files reports exactly
  the right counts per file. The stored row count equals the sum of the reported rows.
  After any number of retries of the same run, exactly one copy of each row is stored.
- **SC-005**: A file-read task on a 10 MB file, and an import of 20 files of 1 MB each,
  each finish within their default timeouts (10 s and 60 s) on a developer machine.
- **SC-006**: In development, test and composed environments, 100% of sent messages are
  captured locally, and 0 reach a real recipient.
- **SC-007**: No log line or stored error message produced by a task contains file content,
  form values, email addresses or email bodies. This is checked by tests that use
  recognisable marker values.
- **SC-008**: 100% of refused uploads leave nothing stored. 100% of accepted uploads can
  then be imported by reference.
- **SC-009**: Every executor stops within 1 second of its stop signal, in 100% of
  timeout tests.
- **SC-010**: An operator can tell from a failed run's error code alone, with no logs,
  whether to fix the input (permanent) or wait (retryable).

## Assumptions

### Taken from `docs/requirements.md` (reference notes)

Each item below is adopted from the reference notes and is not decided by the user's
request. `/speckit-clarify` can confirm or change them.

| # | Assumption | Source in `docs/requirements.md` |
|---|---|---|
| A1 | A file-read task reads one file from a valid location and stores a summary or metadata about it. | §2 FR04 |
| A2 | A file-import task takes several files, parses them, stores basic data from them, and reports which files succeeded and which failed. | §2 FR05 |
| A3 | A form-fill task fills data according to a JSON template, and its output matches the template. | §2 FR06 |
| A4 | An email task sends on schedule with subject, body and recipients, and records a send log and status. | §2 FR07 |
| A5 | Files are only accessed inside the read area and the upload area. Only relative paths are accepted, and traversal is refused. | §4 "File access" |
| A6 | Import input comes from uploaded files (multipart upload returning file references) and from relative paths in the read area. The formats are CSV and JSON. | §4 "File import input" |
| A7 | The form template is inline JSON: field definitions (key, type, required, default) plus an output shape with `{{key}}` placeholders. | §4 "Form template" |
| A8 | Email goes through SMTP. In development and tests it goes to a local capture service, and the server's message identifier is stored. | §4 "Email transport" |
| A9 | Task errors are classified as retryable or permanent. Permanent errors fail immediately. | §4 "Retry" |
| A10 | Every task has a timeout, enforced by a stop signal. | §4 "Timeout", §3 NFR04 |
| A11 | Payloads are validated per task type. | §3 NFR05 |
| A12 | Evidence: unit and e2e tests for file read, a mixed good/bad file import test, form-fill unit tests (valid, missing field, wrong type), and an email integration test against the capture service. | §5 FR04–FR07 |

### Other assumptions (reasonable defaults chosen for this spec)

- **Scope boundaries**: these are out of scope:
  - dashboard screens for upload and results (feature 005);
  - email attachments;
  - templated email bodies;
  - querying or exporting imported records through the API;
  - deleting uploaded files, or retention rules for them;
  - checking that the mail server is up in readiness. Mail outages are handled by retries,
    not by marking the system unready.
- **Result shapes** come from the reference notes:
  - email, form fill and file import from `docs/api-contract.md` §3–4;
  - file read from `docs/architecture.md` §4, as `docs/api-contract.md` does not show it.
- **Numbers taken from the reference notes** (`docs/architecture.md` §8,
  `docs/api-contract.md` §3–4):
  - upload size limit 10 MB;
  - at most 20 files per upload and per import;
  - allowed upload extensions `.csv`, `.json`, `.txt`;
  - default timeouts 10 s (read), 60 s (import), 5 s (form fill) and 15 s (email);
  - sender `scheduler@local.test`.
  The 64 KB result limit and the 500-character message limit come from 003.
- **Two error codes are added** to the reference catalogue (`docs/api-contract.md` §5):
  - `MAIL_REJECTED` (permanent), so that a message the server refuses for good is not
    retried pointlessly;
  - `FILE_TOO_LARGE` (permanent), so that an import file given by path cannot exhaust
    memory.
  The plan MUST add both to the reference catalogue.
- **File-level atomicity in import**: a file with one bad row fails whole, rather than
  skipping bad rows. This keeps the report honest ("imported" means every row) and matches
  the per-file reporting in the reference notes.
- **When every import file fails**, the run's error is the first file's error. The reference
  notes only say the run fails with `PARSE_ERROR` or `FILE_NOT_FOUND`. They do not say which
  one when the files fail differently.
- **Import rows are stored once per attempt and replace earlier attempts' rows**. This is
  how import meets 003's "safe to run again" obligation. The reference notes do not cover
  retries of an import.
- **CSV values are stored as text**, with no type guessing. JSON values keep their types.
  Files are read as UTF-8. The file-read task's `encoding` option (002) applies only to its
  preview.
- **Email may be duplicated** in the rare case of a crash between sending and recording.
  Mail delivery cannot be made exactly-once. The run identifier header (FR-033) makes such
  duplicates recognisable.
- **Form-fill data is validated again at run time** as a safety check. Creation already
  validates it (002), so these failures should not happen in practice.
- **Content type** for file read and upload comes from the file extension. File content is
  not inspected.
- **Uploads have no owner**: like the rest of the system, uploads have no authentication.
  Anyone who can reach the api can upload files and use any reference.
