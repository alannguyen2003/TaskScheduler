# Contract: Configuration additions (002)

These variables are added to the **api** schema (`packages/infrastructure/src/config/schema.ts`).
The worker reads none of them until feature 003, which moves the ones it needs into the base
schema.

`.env.example` MUST list them, and the existing test that compares `.env.example` with the
schema enforces this. Validation behaviour, exit codes and secret handling are unchanged from
[001 configuration](../../001-foundation/contracts/configuration.md).

| Variable | Services | Required | Default | Rule | Secret | Used for |
|---|---|---|---|---|---|---|
| `DEFAULT_TIMEZONE` | api | no | `Asia/Ho_Chi_Minh` | an IANA name accepted by `Intl.DateTimeFormat` | no | cron timezone when the request omits it (FR-003) |
| `RETRY_MAX_ATTEMPTS` | api | no | `3` | integer 1–10 | no | stored `maxAttempts` when omitted (FR-004) |
| `TIMEOUT_FILE_READ_MS` | api | no | `10000` | integer 1000–300000 | no | stored `timeoutMs` for `FILE_READ` |
| `TIMEOUT_FILE_IMPORT_MS` | api | no | `60000` | integer 1000–300000 | no | stored `timeoutMs` for `FILE_IMPORT` |
| `TIMEOUT_FORM_FILL_MS` | api | no | `5000` | integer 1000–300000 | no | stored `timeoutMs` for `FORM_FILL` |
| `TIMEOUT_EMAIL_MS` | api | no | `15000` | integer 1000–300000 | no | stored `timeoutMs` for `EMAIL` |
| `MAX_IMPORT_FILES` | api | no | `20` | integer 1–100 | no | upper bound of `FILE_IMPORT.files` (FR-011); also used by uploads in 004 |

Example reasons:
- `must be an IANA timezone name`
- `must be an integer between 1000 and 300000`

## Wiring

`apps/api/src/composition/schedules.module.ts` builds two things from the loaded config:
- a frozen `ScheduleDefaults` options object for the use cases;
- the contracts request schemas, via `createScheduleRequestSchemas({ maxImportFiles })`.

No code outside the composition root reads these values directly.
