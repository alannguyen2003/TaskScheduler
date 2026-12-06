# API contract — reference notes

> **Reference material — not an implementation spec.** Input for `/speckit.plan`; the feature's `contracts/` folder and the generated OpenAPI are authoritative once they exist. HTTP schemas are implemented as zod schemas in `packages/contracts` and mapped to use-case inputs in `apps/api` — they are not domain types.

---

## 1. Conventions

| Topic | Convention |
|---|---|
| Base path | `/api` (except `/health`, `/ready`, `/docs`) |
| Format | JSON, `camelCase` fields |
| Time | ISO-8601 UTC in requests and responses (`2026-12-05T01:00:00.000Z`); cron timezone as an IANA name |
| IDs | UUID v7 strings |
| Correlation | Request header `X-Correlation-Id` (optional; generated if absent), always echoed in the response header and in error bodies |
| Idempotency | `POST /api/schedules`: optional header `Idempotency-Key`. `POST /api/schedules/push`: `idempotencyKey` (and `source`) in the body, required. Replays return `200` + header `Idempotent-Replayed: true`; first creation sends `Idempotent-Replayed: false`. The key is looked up before validation, so a replay succeeds even after `scheduleAt` has passed |
| Pagination | `?page=1&pageSize=20` (max 100) → `{ items, page, pageSize, total }` |
| Docs | Swagger UI at `/docs`, JSON at `/docs-json` |

### Error envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request payload is invalid",
    "details": [{ "path": "payload.to[0]", "message": "Invalid email" }],
    "correlationId": "0193a3f2-…"
  }
}
```

---

## 2. Enums

| Enum | Values |
|---|---|
| `TaskType` | `FILE_READ`, `FILE_IMPORT`, `FORM_FILL`, `EMAIL` |
| `ScheduleStatus` | `active`, `paused`, `cancelled`, `completed` |
| `RunStatus` | `pending`, `running`, `retrying`, `success`, `failed`, `cancelled` |
| `AttemptOutcome` | `running`, `success`, `failed`, `timeout`, `stalled` |
| `CancelReason` | `USER_CANCELLED`, `PAUSED`, `OVERLAP_SKIPPED`, `MISFIRE_SKIPPED` |

---

## 3. Endpoints

| Method | Path | Purpose | Success |
|---|---|---|---|
| POST | `/api/schedules` | Create a schedule | `201` (`200` on replay) |
| POST | `/api/schedules/push` | Push from an external system | `202` (`200` on replay) |
| GET | `/api/schedules` | List schedules | `200` |
| GET | `/api/schedules/:id` | Schedule detail (+ latest runs) | `200` |
| GET | `/api/schedules/:id/runs` | Runs with attempts, paginated | `200` |
| PATCH | `/api/schedules/:id/cancel` | Cancel | `200` |
| PATCH | `/api/schedules/:id/pause` | Pause *(added)* | `200` |
| PATCH | `/api/schedules/:id/resume` | Resume *(added)* | `200` |
| POST | `/api/files` | Upload files (multipart, field `files`) for `FILE_IMPORT` | `201` |
| GET | `/api/cron-preview` | Describe a cron rule and list its next fire times *(added in 005)* | `200` |
| GET | `/health` | Liveness | `200` |
| GET | `/ready` | Readiness: DB + active engine | `200` / `503` |

### POST /api/schedules

```json
{
  "type": "EMAIL",
  "payload": {
    "to": ["ops@example.test"],
    "subject": "Daily report",
    "body": "<p>Report attached.</p>",
    "isHtml": true
  },
  "cronExpr": "0 8 * * 1-5",
  "timezone": "Asia/Ho_Chi_Minh",
  "maxAttempts": 3,
  "timeoutMs": 15000
}
```

- Exactly one of `scheduleAt` (future ISO time) or `cronExpr` (+ optional `timezone`).
- `maxAttempts` (1–10) and `timeoutMs` (1 000–300 000) are optional overrides.

Response `201`:

```json
{
  "id": "0193a3f2-…",
  "type": "EMAIL",
  "status": "active",
  "timing": { "kind": "cron", "cronExpr": "0 8 * * 1-5", "timezone": "Asia/Ho_Chi_Minh" },
  "nextRunAt": "2026-12-02T01:00:00.000Z",
  "maxAttempts": 3,
  "timeoutMs": 15000,
  "createdAt": "2026-12-01T10:00:00.000Z"
}
```

### POST /api/schedules/push

Same body as create, plus:

```json
{ "idempotencyKey": "erp-invoice-2026-12-01-42", "source": "erp", "type": "FORM_FILL", "payload": { "…": "…" }, "scheduleAt": "2026-12-01T11:00:00.000Z" }
```

- "Same request" means the same SHA-256 fingerprint of the request body as submitted:
  - object field order is ignored;
  - `idempotencyKey` is excluded;
  - `source` is included;
  - an omitted default differs from an explicit one.
  (`specs/002-schedule-api`, research R3.)
- Same key + same request → `200`, the existing schedule in its current state,
  `Idempotent-Replayed: true`.
- Same key + different request → `409 IDEMPOTENCY_KEY_CONFLICT`.
- Keys are unique across create and push.

### GET /api/schedules

Query: `status`, `type`, `lastRunStatus`, `source`, `page`, `pageSize`, `sort` (`createdAt` \| `-createdAt` \| `nextRunAt` \| `-nextRunAt`, default `-createdAt`; schedules without a next run sort last). Unknown parameters → `400 VALIDATION_ERROR`.

Item: schedule fields + `lastRun: { id, status, scheduledAt, finishedAt } | null` + `nextRunAt | null`.

### GET /api/schedules/:id

Schedule fields + `payload` + `latestRuns` (last 5, without attempts).

### GET /api/schedules/:id/runs

```json
{
  "items": [{
    "id": "…", "scheduledAt": "…", "status": "success", "attemptCount": 2,
    "result": { "messageId": "<…@local.test>", "accepted": ["ops@example.test"], "rejected": [] },
    "lastError": null, "cancelReason": null,
    "attempts": [
      { "attemptNo": 1, "dueAt": "…", "startedAt": "…", "finishedAt": "…", "lagMs": 42, "outcome": "failed", "errorCode": "MAIL_SEND_FAILED", "correlationId": "…" },
      { "attemptNo": 2, "dueAt": "…", "startedAt": "…", "finishedAt": "…", "lagMs": 37, "outcome": "success", "errorCode": null, "correlationId": "…" }
    ]
  }],
  "page": 1, "pageSize": 20, "total": 1
}
```

### PATCH /:id/cancel | /:id/pause | /:id/resume

No body. Returns the updated schedule. Invalid transition → `409 INVALID_STATE_TRANSITION`
with `details: [{ path: "status", message: "<from>" }, { path: "action", message: "<action>" }]`
(envelope detail shape).

Pause holds the upcoming run (still `pending`, withdrawn from the scheduler, `nextRunAt: null`).
Resume hands it off again; a late recurring run is cancelled (`PAUSED`) and replaced by the
next occurrence (`specs/002-schedule-api`, clarification 2026-12-04).

### POST /api/files

Multipart, field `files` (1..`MAX_IMPORT_FILES`, each ≤ `MAX_UPLOAD_MB`, `.csv`/`.json`/`.txt`).

```json
{ "files": [{ "fileRef": "upl_0f3c5e9a7b2d4c61a8e0f1b2c3d4e5f6", "originalName": "customers.csv", "sizeBytes": 2048, "mimeType": "text/csv" }] }
```

`201 Created`, files in upload order. `fileRef` matches `^upl_[0-9a-f]{32}$`; `mimeType` is the canonical type for the extension. All or nothing: on any error nothing is stored.

| Situation | Status | Code | `details` |
|---|---|---|---|
| a file over `MAX_UPLOAD_MB` | 413 | `PAYLOAD_TOO_LARGE` | `[{ path: "files", message: "each file must be at most N MB" }]` |
| an extension other than `.csv`/`.json`/`.txt` | 415 | `UNSUPPORTED_FILE_TYPE` | `[{ path: "files[i]", … }]` |
| a declared type that contradicts the extension | 415 | `UNSUPPORTED_FILE_TYPE` | `[{ path: "files[i]", … }]` |
| no files, not multipart, or more than `MAX_IMPORT_FILES` | 400 | `VALIDATION_ERROR` | `[{ path: "files", message: "must have 1 to N files" }]` |
| a file under another field, or malformed multipart | 400 | `VALIDATION_ERROR` | fixed message; field names are never echoed |

Messages never echo a file name or content (`specs/004-task-handlers/contracts/http-files.md`).

### GET /api/cron-preview

*Added in `005-web-dashboard`*: the live preview of the create form, and the rule description on the detail screen.

Query: `cronExpr` (required, 5 fields, 1–100 characters), `timezone` (IANA; default `DEFAULT_TIMEZONE`), `count` (1–10, default 5). Unknown parameters are refused.

```json
{ "cronExpr": "0 8 * * 1-5", "timezone": "Asia/Ho_Chi_Minh", "description": "At 08:00, Monday through Friday",
  "occurrences": ["2026-12-07T01:00:00.000Z", "2026-12-08T01:00:00.000Z", "…"] }
```

- The calculation is the one create uses: `occurrences[0]` equals the `nextRunAt` that a create at the same moment would get. Occurrences are UTC and strictly increasing.
- The answer carries `Cache-Control: no-store`, because the times depend on "now".
- Refusals are the same as create's: `400 INVALID_CRON_EXPRESSION` (`details: [{ path: "cronExpr", message: "syntax" | "no future occurrence" }]`), or `400 VALIDATION_ERROR` for a field count other than 5, an unknown zone, or a `count` out of range.

Contract: `specs/005-web-dashboard/contracts/http-cron-preview.md`.

### GET /health · GET /ready

```json
{ "status": "ok" }
{ "status": "ready", "checks": { "database": "ok", "engine": { "name": "bullmq", "status": "ok" } } }
```

`/ready` returns `503` with the standard error envelope (code `SERVICE_UNAVAILABLE`). `details` holds one entry per failing check: `{ "path": "checks.database", "message": "down" }`, or `{ "path": "checks.engine", "message": "down (engine: bullmq)" }` (decided in `specs/001-foundation`).

---

## 4. Payloads per task type

| Type | Payload | Rules |
|---|---|---|
| `FILE_READ` | `{ path, encoding?, previewChars? }` | `path` relative to `FILES_BASE_DIR`; `encoding` default `utf8`; `previewChars` ≤ 2000, default 500 |
| `FILE_IMPORT` | `{ files: [{ fileRef } \| { path }], format?, dataset? }` | 1..`MAX_IMPORT_FILES`; `format` = `csv`\|`json`\|`auto` (default `auto`); `dataset` label for stored records |
| `FORM_FILL` | `{ template: { fields, output }, data }` | `fields`: `[{ key, type: string\|number\|boolean\|date, required, default? }]`; `output`: any JSON with `"{{key}}"` placeholders; unknown placeholders rejected at validation |
| `EMAIL` | `{ to, cc?, bcc?, subject, body, isHtml? }` | `to` 1..50 valid emails; `subject` 1..200 chars; `body` ≤ 100 KB |

Results (`items[].result` of a successful run; schemas in `specs/004-task-handlers/contracts/task-results.md`):

| Type | Result |
|---|---|
| `FILE_READ` | `{ path, sizeBytes, mimeType, lineCount, sha256, preview }`: `path` as given; `mimeType` from the extension (`application/octet-stream` when unknown); `lineCount` counts a last line without a line break; `sha256` of the raw bytes; `preview` at most `previewChars` code points decoded with `encoding` |
| `FILE_IMPORT` | `{ total, succeeded, failed, rowsImported, files: [{ ref, status: "imported", rows } \| { ref, status: "failed", error: { code, message } }] }` |
| `FORM_FILL` | `{ output }` |
| `EMAIL` | `{ messageId, accepted, rejected }`: `messageId` is the message's `Message-ID` |

`FILE_IMPORT` outcome: each file is processed independently. The run is `success` when at least one file is imported, with the per-file report in `result`. It is `failed` (`PARSE_ERROR` / `FILE_NOT_FOUND`) only when every file fails.

`FORM_FILL` example:

```json
{
  "template": {
    "fields": [
      { "key": "name", "type": "string", "required": true },
      { "key": "amount", "type": "number", "required": true },
      { "key": "currency", "type": "string", "required": false, "default": "VND" }
    ],
    "output": { "customer": "{{name}}", "invoice": { "total": "{{amount}}", "currency": "{{currency}}" } }
  },
  "data": { "name": "Nguyen Van A", "amount": 150000 }
}
```

Result: `{ "output": { "customer": "Nguyen Van A", "invoice": { "total": 150000, "currency": "VND" } } }`. A placeholder that is the whole string keeps the field's type.

---

## 5. Error codes

### HTTP (from the API)

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | body/query/params fail the schema |
| `UNSUPPORTED_TASK_TYPE` | 400 | unknown `type` |
| `INVALID_CRON_EXPRESSION` | 400 | cron cannot be parsed |
| `SCHEDULE_IN_PAST` | 400 | `scheduleAt` is not in the future |
| `NOT_FOUND` | 404 | no route matches the method and path |
| `SCHEDULE_NOT_FOUND` | 404 | unknown id |
| `INVALID_STATE_TRANSITION` | 409 | cancel/pause/resume not allowed from current status |
| `IDEMPOTENCY_KEY_CONFLICT` | 409 | same key, different payload |
| `PAYLOAD_TOO_LARGE` | 413 | upload or body over limit |
| `UNSUPPORTED_FILE_TYPE` | 415 | upload extension/MIME not allowed |
| `SERVICE_UNAVAILABLE` | 503 | dependency down (`/ready`) |
| `INTERNAL_ERROR` | 500 | anything unexpected (details hidden, logged) |

### Run-level (stored on attempts / `lastError`, not HTTP)

| Code | Retryable | When |
|---|---|---|
| `TASK_TIMEOUT` | yes | executor exceeded `timeoutMs` |
| `RUN_STALLED` | yes | worker lost the run (recovered by `RecoverStalledRuns`) |
| `MAIL_SEND_FAILED` | yes | SMTP error |
| `MAIL_REJECTED` | no | the server refused the message or every recipient for good (5xx) |
| `FILE_NOT_FOUND` | no | path/fileRef does not exist |
| `FILE_ACCESS_DENIED` | no | path outside the sandbox |
| `FILE_TOO_LARGE` | no | a file imported by path is over `MAX_UPLOAD_MB` |
| `PARSE_ERROR` | no | CSV/JSON cannot be parsed, is empty, or is not UTF-8; the message names the first bad row |
| `TEMPLATE_FIELD_MISSING` | no | required form field missing |
| `TEMPLATE_FIELD_INVALID` | no | field has the wrong type |
| `EXECUTOR_ERROR` | yes (no for a result over 64 KB) | unexpected executor error |

`MAIL_SEND_FAILED` covers an unreachable server and temporary (4xx) refusals. `MAIL_REJECTED` and `FILE_TOO_LARGE` were added by `specs/004-task-handlers` (spec Assumptions; research R18).
