# Contract: Log events added by 004

The record schema and guarantees are unchanged from 001 and 003.

- **Executor records** are written through `ctx.logger` (research R4). They carry the 003
  execution fields: `correlationId`, `originCorrelationId`, `deliveryCorrelationId`,
  `scheduleId`, `runId`, `attempt` and `engine`.
- **Executor records carry only** counts, sizes, codes, durations and fixed reasons (FR-007).
  They never carry file content, form values, email addresses, subjects or bodies.
  Tests check this with marker values (SC-007).

| Event | Service | Level | Extra fields | Spec |
|---|---|---|---|---|
| `task.completed` | worker | info | `type`, `durationMs`, plus per type: FILE_READ `sizeBytes`, `lineCount`; FILE_IMPORT `total`, `succeeded`, `failed`, `rowsImported`, `stored` (`stored` \| `superseded`); FORM_FILL `fieldCount`; EMAIL `acceptedCount`, `rejectedCount` | FR-007 |
| `task.failed` | worker | warn | `type`, `durationMs`, `errorCode`, `retryable`; for unexpected errors also `errName`, `errCode` (never the message); FILE_IMPORT also `failedFiles` | FR-007 |
| `files.uploaded` | api | info | `count`, `totalBytes` (never names) | FR-015 |
| `files.upload_rejected` | api | info | `reason` (`count`, `type`, `size`), `count` | FR-014 |
| `files.upload_rollback_failed` | api | error | `count`, `err` (a file-system error only) | R12 step 5 |

The 003 records `run.attempt_succeeded` and `run.attempt_failed` are unchanged. Because
executors now throw only `TaskError` (research R3), `run.attempt_failed` no longer carries
`err` for executor failures. It still does for failures raised outside an executor.
