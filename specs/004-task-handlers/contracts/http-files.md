# Contract: `POST /api/files` (004)

The only endpoint this feature adds. It is documented in OpenAPI (`/docs`), the README and the
Bruno collection (`api-collection/files/`) (FR-036).

## Request

- `Content-Type: multipart/form-data`
- Field `files`: 1 to `MAX_IMPORT_FILES` file parts (default 20). Text fields are ignored. A
  file part under any other field name is refused.
- Each file:
  - is at most `MAX_UPLOAD_MB` MiB (default 10);
  - has the extension `.csv`, `.json` or `.txt` (case-insensitive);
  - has a declared `Content-Type` that is empty, `application/octet-stream`, or compatible with
    the extension (research R12).
- The optional `X-Correlation-Id` header works as in 001.

## Response `201 Created`

```json
{
  "files": [
    { "fileRef": "upl_0f3c5e9a7b2d4c61a8e0f1b2c3d4e5f6", "originalName": "customers.csv", "sizeBytes": 2048, "mimeType": "text/csv" }
  ]
}
```

- `files` keeps the upload order.
- `fileRef` matches `^upl_[0-9a-f]{32}$`, the same pattern `FILE_IMPORT.files[].fileRef`
  accepts (002).
- `mimeType` is the canonical type for the extension (`text/csv`, `application/json`,
  `text/plain`).

The zod schema is `UploadFilesResponseSchema` in `packages/contracts/src/files.ts`.

## Errors (standard envelope; nothing is stored in any case)

| Situation | Status | Code | `details` |
|---|---|---|---|
| A file over the size limit | 413 | `PAYLOAD_TOO_LARGE` | `[{ path: "files", message: "each file must be at most N MB" }]` |
| An extension that is not allowed | 415 | `UNSUPPORTED_FILE_TYPE` | `[{ path: "files[i]", message: "extension must be one of .csv, .json, .txt" }]` |
| A declared type that contradicts the extension | 415 | `UNSUPPORTED_FILE_TYPE` | `[{ path: "files[i]", message: "declared type does not match the extension" }]` |
| No files, or a request that is not multipart | 400 | `VALIDATION_ERROR` | `[{ path: "files", message: "must have 1 to N files" }]` |
| More than `MAX_IMPORT_FILES` files | 400 | `VALIDATION_ERROR` | `[{ path: "files", message: "must have 1 to N files" }]` |
| A file under another field, or malformed multipart | 400 | `VALIDATION_ERROR` | fixed message, no echo of field names |
| Storage or database failure | 500 | `INTERNAL_ERROR` | — (logged) |

Messages and details never echo an original file name or file content.

## Guarantees

| # | Guarantee | Spec |
|---|---|---|
| H1 | All or nothing: on any error, no `uploaded_files` row and no committed file exist for the request | FR-014, SC-008 |
| H2 | The stored name is the reference. The original name never chooses a location | FR-016 |
| H3 | A stored file is never modified (mode `0444`, no update path) and can be imported any number of times | FR-017 |
| H4 | An accepted upload can be imported by reference at once | SC-008 |
