# Data Model: Task Handlers (004)

The decisions behind this model are in [research.md](./research.md). The port signatures are in
[contracts/ports.md](./contracts/ports.md).

---

## 1. Domain (`packages/domain`, pure TS)

### 1.1 Error catalogue: `execution/task-error-catalogue.ts`

| Code | Retryable | Produced by |
|---|---|---|
| `FILE_NOT_FOUND` | no | file read, file import (per file) |
| `FILE_ACCESS_DENIED` | no | file read, file import (per file) |
| `FILE_TOO_LARGE` | no | file import (path entries only) |
| `PARSE_ERROR` | no | file import (per file) |
| `TEMPLATE_FIELD_MISSING` | no | form fill |
| `TEMPLATE_FIELD_INVALID` | no | form fill |
| `MAIL_SEND_FAILED` | yes | email |
| `MAIL_REJECTED` | no | email |
| `EXECUTOR_ERROR` | yes (003), or no for the X1 result-size case | any executor (unexpected), `runExecutorWithTimeout` |
| `TASK_TIMEOUT` | yes | `runExecutorWithTimeout` (003) |
| `RUN_STALLED` | yes | stalled recovery (003) |

- **`taskError(code, message)`** builds a `TaskError` with the catalogue's flag and clips the
  message to 500 characters.
- **Message builders** take only `ref` (a relative path or `upl_…`), field keys, row
  numbers, counts and fixed reasons (FR-006):
  - `fileNotFound`, `fileAccessDenied`, `fileTooLarge`;
  - `parseError(ref, row | null, reason)`;
  - `templateFields(missing, invalid)`;
  - `mailSendFailed(reason)`, `mailRejected(reason)`;
  - `unexpected(type, nameOrCode)`.

### 1.2 Payload views: `schedules/payloads/views.ts`

| View | Fields (defaults) |
|---|---|
| `FileReadView` | `path`, `encoding` (`utf8`; one of `utf8`, `utf16le`, `latin1`, `ascii`), `previewChars` (500) |
| `FileImportView` | `files: ({ kind: "upload", fileRef } \| { kind: "path", path })[]`, `format` (`auto`; or `csv`, `json`), `dataset?` |
| `FormFillView` | `template: { fields: FormField[], output: JsonValue }`, `data: JsonObject` |
| `EmailView` | `to`, `cc` (`[]`), `bcc` (`[]`), `subject`, `body`, `isHtml` (false) |

`FormField` is `{ key, type: "string" | "number" | "boolean" | "date", required, default? }`.
`hasDefault` is the presence of the `default` key, not its value.

### 1.3 Files: `files/`

| Item | Rule |
|---|---|
| `FileRef` | `upl_` followed by 32 lowercase hex characters. `isFileRef(value)` |
| `mediaTypeFor(name)` | Uses the lower-cased extension. `.txt` and `.log` → `text/plain`; `.md` → `text/markdown`; `.csv` → `text/csv`; `.json` → `application/json`; `.xml` → `application/xml`; `.html` → `text/html`; `.pdf` → `application/pdf`; `.png`, `.jpg` and `.jpeg` → `image/*`. Anything else → `application/octet-stream` |
| `UploadRules` | Allowed extensions are `.csv`, `.json` and `.txt` (case-insensitive). The declared-type compatibility table is in research R12. `check(name, declaredType, sizeBytes, maxBytes)` returns the canonical media type or throws |
| `LineTally` | `push(text)` then `count()`: the number of `\n`, plus 1 if the text is non-empty and its last character is not `\n` |
| `PreviewCollector(limit)` | `push(text)` keeps the first `limit` code points. `full` becomes true once it has them, so callers can stop decoding for the preview |
| `resolveImportFormat(requested, name, text)` | `csv` or `json` if requested. Otherwise, with `auto`, the format comes from the `.csv` or `.json` extension. Failing that, the first non-blank character decides: `[` gives `json`, anything else `csv` |

### 1.4 Import report: `execution/import-report.ts`

```ts
type ImportFileOutcome =
  | { ref: string; status: "imported"; rows: number }
  | { ref: string; status: "failed"; error: TaskError };

importOutcome(entries: ImportFileOutcome[]):
  | { kind: "success"; result: FileImportResult }
  | { kind: "failure"; error: TaskError }
```

- **Success**: at least one file is `imported`.
  - `total` is the number of entries;
  - `succeeded` and `failed` are the counts of each status;
  - `rowsImported` is the sum of `rows`;
  - `files` keeps payload order. Each entry is `{ ref, status, rows }` or
    `{ ref, status, error: { code, message } }`.
- **Failure**: every file failed.
  - the code is the first entry's code;
  - the message is `All N files failed; first: <message>`;
  - the error is retryable if any entry is retryable.

### 1.5 Forms: `forms/form-template.ts`

- `matchesFieldType(type, value)`:
  - `string`: a string;
  - `number`: a finite number;
  - `boolean`: a boolean;
  - `date`: an ISO date (`YYYY-MM-DD`), or an ISO date-time with `Z` or an `±hh:mm` offset.
- `valueOf(field, data)`: the supplied value if the key is present, else the default if there
  is one, else *absent* (FR-027).
- `checkFormData(template, data) → { missing, invalid }`:
  - `missing`: required fields with no value and no default, plus placeholder names that
    match no field, in template order (placeholders last);
  - `invalid`: present values that fail `matchesFieldType`.
- `fillTemplate(template, data) → JsonValue`, by FR-026:

  | Node | Result |
  |---|---|
  | string equal to `{{k}}` | value of `k` with its type kept, or `null` if absent |
  | string with embedded `{{k}}` | each match replaced by `String(value)`, or `""` if absent |
  | other string, number, boolean, null | unchanged |
  | array | each item filled |
  | object | same keys, each value filled |

### 1.6 Upload errors: `files/errors.ts` (DomainError subclasses)

| Error | `code` | HTTP (apps/api map) | Details |
|---|---|---|---|
| `InvalidUploadError` | `VALIDATION_ERROR` | 400 | `[{ path: "files", message: "must have 1 to N files" }]` |
| `UnsupportedFileTypeError` | `UNSUPPORTED_FILE_TYPE` | 415 | `[{ path: "files[i]", message: "extension must be one of .csv, .json, .txt" \| "declared type does not match the extension" }]` |
| `UploadTooLargeError` | `PAYLOAD_TOO_LARGE` | 413 | `[{ path: "files[i]", message: "must be at most N MB" }]` |

Details never echo the original name.

---

## 2. Application (`packages/application`)

### 2.1 Executors: `execution/`

| Executor | Ports (plus `Clock`) | Result | Codes it can produce |
|---|---|---|---|
| `FileReadExecutor` | `FileStore` | `{ path, sizeBytes, mimeType, lineCount, sha256, preview }` | `FILE_NOT_FOUND`, `FILE_ACCESS_DENIED`, `EXECUTOR_ERROR` |
| `FileImportExecutor` | `FileStore`, `UploadedFileRepository`, `ImportParser`, `ImportedRecordRepository` | `{ total, succeeded, failed, rowsImported, files }` | per file: `FILE_NOT_FOUND`, `FILE_ACCESS_DENIED`, `FILE_TOO_LARGE`, `PARSE_ERROR`, `EXECUTOR_ERROR`. Run level: the first file's code, or `EXECUTOR_ERROR` if storing fails |
| `FormFillExecutor` | — | `{ output }` | `TEMPLATE_FIELD_MISSING`, `TEMPLATE_FIELD_INVALID` |
| `EmailExecutor` | `Mailer` | `{ messageId, accepted, rejected }` | `MAIL_SEND_FAILED`, `MAIL_REJECTED`, `EXECUTOR_ERROR` |

`TASK_TIMEOUT` and the result-size `EXECUTOR_ERROR` come from `runExecutorWithTimeout`
(003), for every type.

Every executor works the same way:
1. It reads its view (R2).
2. It honours `ctx.signal`, checking it between files, chunks and stages, and passing it to
   every port call.
3. It catches every non-`TaskError` and rethrows it as `unexpected` (R3).
4. It logs exactly one `task.completed` or `task.failed` event through `ctx.logger` (R4).

### 2.2 Use case: `use-cases/files/upload-files.ts`

```ts
interface UploadFilesInput {
  files: { tempId: string; originalName: string; declaredType: string; sizeBytes: number }[];
}
interface UploadFilesOutput {
  files: { fileRef: string; originalName: string; sizeBytes: number; mimeType: string }[];
}
// deps: UploadStore, UploadedFileRepository, FileRefGenerator, Clock, Logger
// options: { maxFiles, maxBytes }
```

The flow is in research R12, steps 1–6. The invariant is that after `execute` settles, either
every file has a row and a committed file, or none does. The exception is a crash between
commit and insert, which leaves orphan files that no row references and that can never be
imported.

### 2.3 `ExecutionContext` change (003 port)

```ts
interface ExecutionContext {
  readonly signal: AbortSignal;
  readonly runId: string;
  readonly attempt: number;
  readonly logger: Logger;   // NEW: child bound with the run's correlation fields (R4)
}
```

---

## 3. Persistence: migration `0003_task_handlers`

### 3.1 `uploaded_files`

| Column | Type | Rule |
|---|---|---|
| `id` | `text` PK | `CHECK (id ~ '^upl_[0-9a-f]{32}$')`. The file reference, which is also the stored file name |
| `original_name` | `text` | 1–255 characters, no control characters (normalised by the use case) |
| `size_bytes` | `integer` | `CHECK (size_bytes >= 0)` |
| `mime_type` | `text` | the canonical type for the extension |
| `sha256` | `char(64)` | lowercase hex |
| `created_at` | `timestamptz(3)` | written from `Clock` |

There is no update path. Rows and files are immutable (FR-017).

### 3.2 `imported_records`

| Column | Type | Rule |
|---|---|---|
| `id` | `bigint` identity PK | storage id only |
| `run_id` | `uuid` | FK → `task_runs(id)`, `ON DELETE RESTRICT` |
| `attempt_no` | `integer` | the attempt that stored the row (R8) |
| `source_file` | `text` | the reference or path as given |
| `row_number` | `integer` | `CHECK (row_number >= 1)`, data rows only |
| `dataset` | `text` null | the payload's `dataset` |
| `data` | `jsonb` | CSV: an object of column → string; JSON: the object as is |

- `UNIQUE (run_id, source_file, row_number)` gives the "one copy" backstop (SC-004). It also
  serves "find by run".
- The write path is only `replaceForAttempt` (R8): an advisory lock, then the higher-attempt
  guard, then delete and insert, then the abort check, all in one transaction.

Prisma models are `UploadedFile` and `ImportedRecord`. Neither leaves `infrastructure`.

### 3.3 Files on disk

| Location | Contents | Written by |
|---|---|---|
| `FILES_BASE_DIR/**` | operator files (compose: `samples/files`, read-only) | nobody (by the system) |
| `UPLOADS_DIR/upl_<hex>` | committed uploads, mode `0444` | api (`LocalUploadStore.commit`) |
| `UPLOADS_DIR/.incoming/<random>` | multer temp files, removed on commit, discard or multer error | api (multer) |

---

## 4. Invariants (checked by tests)

| # | Invariant | Spec | Test level |
|---|---|---|---|
| I1 | No byte is read outside the two areas, even through a link | FR-009, SC-003 | integration (`LocalFileStore`) |
| I2 | A refused upload leaves no row and no committed file. Temp files are removed | FR-014, SC-008 | unit (use case), e2e |
| I3 | The stored rows of a run all have one `attempt_no`, and that is the highest attempt that stored | FR-024, SC-004 | contract (both repositories), e2e retry |
| I4 | A permanent code ends the run after exactly one attempt | SC-002 | worker e2e |
| I5 | No log record or stored message contains a marker from file content, form values, addresses or bodies | FR-006, SC-007 | unit (each executor), e2e logs |
| I6 | Every executor settles within 1 s of the abort | FR-003, SC-009 | contract X4 per executor |
| I7 | Results match the documented schemas | SC-001 | unit (parse with the contracts schemas in api tests) |
