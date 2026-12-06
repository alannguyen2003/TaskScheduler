# Contract: Ports added by 004

Every port is declared in `packages/application/src/ports/` as an interface plus a `Symbol` DI
token (Constitution II). Every port with more than one implementation has a contract suite in
`@sta/application/testing` that imports nothing from vitest (FR-038), the same pattern as 003.

## FileStore (read side): `ports/file-store.ts`

```ts
type FileArea = "files" | "uploads";
interface FileLocation { readonly area: FileArea; readonly relativePath: string }

type FileStoreFailure = "not_found" | "denied" | "too_large" | "io";
class FileStoreError extends Error { constructor(readonly reason: FileStoreFailure) }

interface FileSummary { sizeBytes: number; lineCount: number; sha256: string; preview: string }

interface FileStore {
  /** One streaming pass (research R6). */
  summarize(location: FileLocation,
            options: { encoding: "utf8" | "utf16le" | "latin1" | "ascii"; previewChars: number },
            signal: AbortSignal): Promise<FileSummary>;
  /** The whole file. Rejects `too_large` before reading when size > maxBytes. */
  readBytes(location: FileLocation, options: { maxBytes: number }, signal: AbortSignal): Promise<Uint8Array>;
}
```

| # | Obligation |
|---|---|
| F1 | A path is resolved inside its area. Any target outside it, including through a link, rejects `denied` and reads nothing (research R5) |
| F2 | A missing target, or one that is not a regular file, rejects `not_found` |
| F3 | `summarize` matches the R6 rules: SHA-256 of the raw bytes, lines by `LineTally`, preview by code points, U+FFFD for invalid bytes |
| F4 | An aborted signal rejects with the signal's reason within 1 s |
| F5 | Errors never carry file content. `FileStoreError.message` is the reason only |

The implementations are:
- `LocalFileStore` (infrastructure);
- `InMemoryFileStore` (testing; it can be built with `blockUntilAbort` for X4);
- `BlockOnceFileStore` (testing; it delegates to another `FileStore` and blocks until abort on
  the first `readBytes` of a chosen path, for the import retry e2e test). The suite `describeFileStoreContract` runs
F2–F5 against all three (`BlockOnceFileStore` wrapping `InMemoryFileStore`). F1 needs a real file system, so it is run by `LocalFileStore`'s integration
test only (FR-039).

## UploadStore (write side): `ports/upload-store.ts`

```ts
interface UploadStore {
  /** Hash the temp file, move it to the upload area as `ref`, make it read-only. */
  commit(tempId: string, ref: string): Promise<{ sha256: string }>;
  /** Delete temp files. Best effort, never rejects. */
  discard(tempIds: readonly string[]): Promise<void>;
  /** Delete committed files (rollback after a failed insert). Best effort, never rejects. */
  remove(refs: readonly string[]): Promise<void>;
}
```

| # | Obligation |
|---|---|
| U1 | After `commit`, `FileStore` can read `{ area: "uploads", relativePath: ref }`, and its bytes and SHA-256 equal the temp file's |
| U2 | After `commit`, the temp file is gone. After `discard` or `remove`, the files are gone |
| U3 | `tempId` and `ref` are checked: a `tempId` must be a plain file name inside `.incoming`, and a `ref` must match `FileRef`. Anything else rejects |

The implementations are `LocalUploadStore` and `InMemoryUploadStore`, which share
`InMemoryFileStore`'s map so that U1 can be checked.

## UploadedFileRepository: `ports/uploaded-file-repository.ts`

```ts
interface UploadedFileRecord {
  fileRef: string; originalName: string; sizeBytes: number; mimeType: string; sha256: string; uploadedAt: Date;
}
interface UploadedFileRepository {
  insertMany(files: readonly UploadedFileRecord[]): Promise<void>;   // all or nothing
  findByRef(fileRef: string): Promise<UploadedFileRecord | null>;
}
```

The implementations are `PrismaUploadedFileRepository` and `InMemoryUploadedFiles`. The suite
checks a round trip, all-or-nothing on a duplicate reference, and `null` for an unknown
reference.

## ImportParser: `ports/import-parser.ts`

```ts
class ImportParseError extends Error { constructor(readonly row: number | null, readonly reason: string) }

interface ImportParser {
  /** Rows in order. CSV: Record<string, string>; JSON: the objects as is (research R7). */
  parse(bytes: Uint8Array, format: "csv" | "json", signal: AbortSignal): Promise<JsonObject[]>;
}
```

The implementations are `CsvJsonImportParser` and `ScriptedImportParser` (testing; it returns
scripted rows or errors per input, and can block until abort). The suite
`describeImportParserContract` covers P1–P4 (research R7). `CsvJsonImportParser`'s unit tests
also cover every Edge Case rule. `reason` is a fixed text and never quotes input.

## ImportedRecordRepository: `ports/imported-record-repository.ts`

```ts
interface ImportedRow { sourceFile: string; rowNumber: number; dataset: string | null; data: JsonObject }

interface ImportedRecordRepository {
  replaceForAttempt(input: { runId: string; attempt: number; rows: readonly ImportedRow[] },
                    signal: AbortSignal): Promise<"stored" | "superseded">;
  /** For tests and future read APIs (no HTTP use in 004). */
  findByRun(runId: string): Promise<(ImportedRow & { attempt: number })[]>;
}
```

| # | Obligation |
|---|---|
| R1 | After `stored`, `findByRun` returns exactly `rows`, all with `attempt` |
| R2 | A later `replaceForAttempt` with a higher attempt replaces every earlier row |
| R3 | A `replaceForAttempt` with a lower attempt than the stored one returns `superseded` and changes nothing |
| R4 | Two concurrent calls for one run leave the rows of exactly one call |
| R5 | A signal already aborted when the call is made, or aborted before commit, leaves the stored rows unchanged and rejects |

The implementations are `PrismaImportedRecordRepository` and `InMemoryImportedRecords`.

## Mailer: `ports/mailer.ts`

```ts
interface OutgoingMail {
  to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; isHtml: boolean;
  headers: Readonly<Record<string, string>>;   // e.g. { "X-Run-Id": runId }
}
interface MailReceipt { messageId: string; accepted: string[]; rejected: string[] }
class MailError extends Error { constructor(readonly kind: "temporary" | "permanent", readonly reason: string) }

interface Mailer { send(mail: OutgoingMail, signal: AbortSignal): Promise<MailReceipt> }
```

| # | Obligation |
|---|---|
| M1 | One call sends at most one message. The sender is the configured address |
| M2 | Partial refusal resolves, with the refused addresses in `rejected` |
| M3 | The R11 classification table decides `temporary` or `permanent` |
| M4 | An aborted signal rejects within 1 s |
| M5 | `MailError.reason` never contains an address or body text |

The implementations are `NodemailerMailer` (integration test against Mailpit) and
`RecordingMailer` (testing; it can be scripted to accept, refuse some, refuse all, fail
temporarily or block). The suite `describeMailerContract` runs M1, M2, M4 and M5 against both.
For the Nodemailer run, the harness configures Mailpit's recipient allow-list. Mailpit reports
envelope-only (`bcc`) recipients under a `Bcc` header it adds itself, so tests check `bcc`
against the headers the client wrote (research R11, spike findings).

## FileRefGenerator: `ports/file-ref-generator.ts`

```ts
interface FileRefGenerator { next(): string }   // matches FileRef: upl_ + 32 lowercase hex
```

The implementations are `CryptoFileRefGenerator` (`randomBytes(16)`) and
`SequentialFileRefGenerator` (testing). The suite checks the pattern and that 10 000 calls
give 10 000 distinct references.
