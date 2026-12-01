# Requirements — reference notes

> **Reference material — not an implementation spec.** Authoritative specs live in `specs/` (Spec Kit). Use this file as input for `/speckit.specify` and `/speckit.clarify`.
>
> The original assignment is classified. Everything below is paraphrased; do not paste the original text into the repo.

---

## 1. Context

An internal automation tool: schedule tasks to run once or repeatedly, execute them on time, track their status, and make sure the same work is not executed twice. Suggested duration: 2 weeks. Track: Node.js full-stack.

---

## 2. Functional requirements (paraphrased)

| ID | Requirement | Acceptance signal |
|---|---|---|
| FR01 | Create a scheduled task with a type, a payload, and either a one-off time or a cron expression | Task is persisted |
| FR02 | An endpoint lets external systems push tasks in | Task reaches the scheduler |
| FR03 | A scheduler engine runs jobs on time and retries on failure | Actual execution time is logged |
| FR04 | File-read task: read a file from a valid path | A summary or metadata is stored |
| FR05 | File-import task: accept several files, parse them, store basic data | Report of files succeeded/failed |
| FR06 | Form-fill task: fill data according to a JSON template | Output matches the template |
| FR07 | Email task: send on schedule with subject, body, recipients | Send log and status recorded |
| FR08 | Status API: list tasks and get task detail | List and detail endpoints work |
| FR09 | Idempotency: pushing the same key repeatedly does not create duplicates | No duplicate run |
| FR10 | Cancel or pause a task that has not run yet | Status updates correctly |

Statuses named in the brief: `pending`, `running`, `success`, `failed`, `retrying`.

Minimum endpoints in the brief: create, push, list, detail, cancel, `/health`, `/ready`.

## 3. Non-functional requirements (paraphrased)

| ID | Requirement |
|---|---|
| NFR01 | Clear layering (route/controller/service/repository or equivalent) |
| NFR02 | Every request and every job carries a correlation id in logs |
| NFR03 | Consistent error codes and messages; errors never crash the service |
| NFR04 | Timeout on task processing; retry with a configurable maximum |
| NFR05 | Payload validation per task type |
| NFR06 | Unit tests plus integration/smoke tests for the main flow |
| NFR07 | Runs with `docker compose` |
| NFR08 | OpenAPI/Swagger or equivalent endpoint documentation |

---

## 4. Assumptions and clarifications

The brief leaves these open. The values below are the working assumptions; confirm or change them in `/speckit.clarify`.

| Topic | Working assumption |
|---|---|
| One-off vs recurring | Exactly one of `scheduleAt` / `cronExpr`. `scheduleAt` must be in the future. Cron is 5-field, with an IANA `timezone` (default `Asia/Ho_Chi_Minh`) |
| Schedule vs run | A **schedule** is the definition; each execution is a **run**; each run may have several **attempts** |
| Status sets | Schedule: `active`, `paused`, `cancelled`, `completed`. Run: `pending`, `running`, `retrying`, `success`, `failed`, `cancelled`. The brief's five statuses are run statuses; `cancelled`/`paused` are added for FR10 |
| Push vs create | Push requires `idempotencyKey` and `source`, returns `202 Accepted`. Create accepts an optional `Idempotency-Key` header |
| Idempotency | Three layers: unique idempotency key on schedules; unique `(scheduleId, scheduledAt)` on runs (one run per cron fire); conditional start transition so a run executes once even if delivered twice. Same key + same payload → return the existing schedule; same key + different payload → `409` |
| Pause / resume | Not in the brief's endpoint list; added as `PATCH /:id/pause` and `/:id/resume` |
| Cancel scope | Allowed for `active`/`paused` schedules. Pending runs are cancelled; a run already `running` finishes. Cancelling a finished one-off task → `409` |
| Retry | Exponential backoff with jitter. Max attempts from env, overridable per schedule. Errors are classified retryable vs permanent; permanent errors fail immediately |
| Timeout | Default per task type from env, overridable per schedule; enforced with `AbortSignal` |
| Actual run time | Every attempt stores `scheduledAt`, `startedAt`, `finishedAt`, `lagMs` |
| Misfire | If the system was down at fire time: `MISFIRE_POLICY=fire_once` (default) runs once immediately; `skip` moves on to the next fire |
| Overlap | If a cron fire comes while the previous run of the same schedule is still running, the new run is skipped and recorded as `cancelled` with reason `OVERLAP_SKIPPED` (`OVERLAP_POLICY=skip`) |
| Stuck runs | A run in `running` past `timeout + grace` is treated as a failed attempt (retry or fail) |
| File access | Only inside `FILES_BASE_DIR` (read) and `UPLOADS_DIR` (uploads); relative paths only; traversal rejected |
| File import input | Files uploaded via `POST /api/files` (multipart) → file references; also accepts relative paths under `FILES_BASE_DIR`. Formats: CSV, JSON |
| Form template | Inline JSON template: field definitions (key, type, required, default) + an output shape with `{{key}}` placeholders |
| Email transport | SMTP via Nodemailer; Mailpit in dev/test; the `messageId` is stored |
| Engines | Two interchangeable engines (BullMQ, DB polling), chosen globally via `SCHEDULER_ENGINE` |
| Frontend | Dashboard: list, detail (runs + attempts), create, push simulator |
| Time | Stored and transported in UTC |

---

## 5. Traceability — requirement → use case → evidence

| ID | Use case(s) | Evidence for submission |
|---|---|---|
| FR01 | `CreateSchedule` | e2e test; collection request; row in DB |
| FR02 | `PushSchedule` | e2e test; collection request (202) |
| FR03 | `ExecuteRun`, `HandleRunFailure`, `MaterializeNextRun` | attempt rows with `lagMs`; log excerpt; retry log |
| FR04 | `FileReadExecutor` | unit + e2e test; stored metadata |
| FR05 | `UploadFiles`, `FileImportExecutor` | test with mixed good/bad files; report counts |
| FR06 | `FormFillExecutor` | unit tests (valid, missing field, wrong type) |
| FR07 | `EmailExecutor` | integration test with Mailpit; screenshot of Mailpit |
| FR08 | `ListSchedules`, `GetSchedule`, `ListRuns` | e2e test; collection requests |
| FR09 | `PushSchedule` (+ unique constraints, conditional start) | test pushing the same key N times; concurrency test with 2 workers |
| FR10 | `CancelSchedule`, `PauseSchedule`, `ResumeSchedule` | e2e tests incl. invalid transitions (409) |
| NFR01 | — | layer packages + `pnpm lint:arch` |
| NFR02 | — | log excerpt showing the same id across api → worker |
| NFR03 | — | error-envelope tests; malformed input does not crash |
| NFR04 | — | timeout test; retry test with `FakeClock` |
| NFR05 | — | validation tests per type |
| NFR06 | — | coverage report; test run screenshot |
| NFR07 | — | `docker compose up` screenshot, healthy services |
| NFR08 | — | Swagger UI at `/docs` |

---

## 6. Deliverables

- Source code
- README: local setup, running with each engine, running tests
- API collection (Bruno or Postman), including error cases
- Test report (screenshots/log excerpts per the evidence column above)
- 1-page architecture document (derived from `docs/architecture.md`)

## 7. Open questions for the mentor

- Is a public repository acceptable given the brief is classified?
- Is the BullMQ engine acceptable, or is only the self-built engine evaluated? (Both are planned.)
- Is the file-import input expected as upload, as server paths, or both?
