# Contract: Task results and run-level errors (004)

The results below are stored on `task_runs.result` and returned unchanged by
`GET /api/schedules/:id/runs` as `items[].result`. That response's shape is unchanged
(FR-036). The zod schemas live in `packages/contracts/src/schedules/results.ts`. They are
used for OpenAPI, the README and test assertions.

Every result is JSON of at most 64 KB (003 X1).

## FILE_READ (FR-011)

```json
{
  "path": "reports/daily.txt",
  "sizeBytes": 1234,
  "mimeType": "text/plain",
  "lineCount": 3,
  "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "preview": "first characters…"
}
```

| Field | Rule |
|---|---|
| `path` | the payload's path, as given |
| `sizeBytes` | integer ≥ 0 |
| `mimeType` | from the extension; `application/octet-stream` when unknown |
| `lineCount` | integer ≥ 0. A last line with no line break counts. An empty file gives 0 |
| `sha256` | 64 lowercase hex characters, from the raw bytes |
| `preview` | at most `previewChars` code points, decoded with `encoding` |

## FILE_IMPORT (FR-022)

```json
{
  "total": 3, "succeeded": 2, "failed": 1, "rowsImported": 5,
  "files": [
    { "ref": "upl_0f3c…", "status": "imported", "rows": 3 },
    { "ref": "data/orders.json", "status": "imported", "rows": 2 },
    { "ref": "upl_9ab1…", "status": "failed", "error": { "code": "PARSE_ERROR", "message": "upl_9ab1…: row 2: wrong number of values" } }
  ]
}
```

- `files` keeps the payload's order.
- `rows` appears only on `imported` entries, and `error` only on `failed` entries.
- When every file fails, there is no result: the run fails with the first file's code (FR-023).

## FORM_FILL (FR-028)

```json
{ "output": { "customer": "Nguyen Van A", "invoice": { "total": 150000, "currency": "VND" } } }
```

## EMAIL (FR-030)

```json
{ "messageId": "<3f1c…@local.test>", "accepted": ["a@example.test", "b@example.test", "c@example.test"], "rejected": [] }
```

`messageId` is the message's `Message-ID` (research R11; the FR-030 wording is proposed for
update). `accepted` and `rejected` are address strings.

## Run-level error catalogue (FR-005; `RunErrorCode` in contracts)

| Code | Retryable | Meaning | Operator action |
|---|---|---|---|
| `FILE_NOT_FOUND` | no | the path or upload reference names no regular file | fix the input |
| `FILE_ACCESS_DENIED` | no | outside the area (including through a link), or no permission | fix the input or the permissions |
| `FILE_TOO_LARGE` | no | an import file given by path is over `MAX_UPLOAD_MB` | fix the input |
| `PARSE_ERROR` | no | not valid CSV or JSON, empty, or not valid UTF-8; the message names the first bad row | fix the file |
| `TEMPLATE_FIELD_MISSING` | no | a required field has no value or default, or a placeholder names no field | fix the data |
| `TEMPLATE_FIELD_INVALID` | no | a value does not match its field type | fix the data |
| `MAIL_SEND_FAILED` | yes | the server is unreachable or refused temporarily (4xx) | wait |
| `MAIL_REJECTED` | no | the server refused the message or every recipient for good (5xx) | fix the recipients or the message |
| `EXECUTOR_ERROR` | yes (no when the result is over 64 KB) | an unexpected failure | wait; check the worker logs if it persists |
| `TASK_TIMEOUT` | yes | the attempt exceeded `timeoutMs` (003) | wait, or raise `timeoutMs` |
| `RUN_STALLED` | yes | the worker was lost mid-attempt (003) | wait |

Messages follow FR-006. They may name a relative path, a reference, a field key, a row number
and counts. They never contain file content, form values, addresses or bodies.
