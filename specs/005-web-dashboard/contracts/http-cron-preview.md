# HTTP contract: `GET /api/cron-preview`

**Feature**: 005-web-dashboard | **Decision**: [research R1](../research.md#r1-cron-preview-entry-point-fr-034-fr-034a-sc-006)

This is a read-only endpoint. For a repeat rule and timezone, it returns a plain-words
description and the next occurrences, computed by the same calculator schedule creation
uses. It creates and stores nothing. It is the only HTTP contract change of feature 005.

## Request

`GET /api/cron-preview?cronExpr=<expr>&timezone=<zone>&count=<n>`

| Param | Required | Schema (contracts `CronPreviewQuerySchema`, strict) |
|---|---|---|
| `cronExpr` | yes | string, 1–100 chars, exactly 5 whitespace-separated fields (the same rule as create's `cronExpr`) |
| `timezone` | no | an IANA name (the same rule as create's `timezone`). Default: `DEFAULT_TIMEZONE` |
| `count` | no | integer 1–10 (coerced from the query string). Default: 5 |

Unknown parameters are refused. Headers are as for every request: `X-Correlation-Id` is
optional and echoed back.

## Response `200`

`CronPreviewResponseSchema`:

```json
{
  "cronExpr": "0 8 * * 1-5",
  "timezone": "Asia/Ho_Chi_Minh",
  "description": "At 08:00, Monday through Friday",
  "occurrences": [
    "2026-12-07T01:00:00.000Z",
    "2026-12-08T01:00:00.000Z",
    "2026-12-09T01:00:00.000Z",
    "2026-12-10T01:00:00.000Z",
    "2026-12-11T01:00:00.000Z"
  ]
}
```

- `occurrences` has exactly `count` items: ISO-8601 UTC with milliseconds, strictly
  increasing, each strictly after the server's current time.
- `occurrences[0]` is the `nextRunAt` that `POST /api/schedules` would assign to this rule
  and zone at the same instant (spec SC-006).
- A local time skipped by a DST change does not occur that day, as in execution.
- `Cache-Control: no-store`, because the answer depends on the current time.

## Errors (standard envelope; no new code)

| Situation | Status | Code | `details` |
|---|---|---|---|
| `cronExpr` missing, empty, longer than 100 chars, or not 5 fields | 400 | `VALIDATION_ERROR` | `[{ path: "cronExpr", … }]` |
| `timezone` not an IANA name | 400 | `VALIDATION_ERROR` | `[{ path: "timezone", message: "must be an IANA timezone name" }]` |
| `count` not an integer in 1–10 | 400 | `VALIDATION_ERROR` | `[{ path: "count", … }]` |
| unknown query parameter | 400 | `VALIDATION_ERROR` | `[{ path: "<name>", … }]` |
| a field the calculator cannot read (`61 * * * *`, `L`, `?`, macros) | 400 | `INVALID_CRON_EXPRESSION` | `[{ path: "cronExpr", message: "syntax" }]` |
| a rule that never fires (`0 0 31 2 *`), or fewer than `count` occurrences exist | 400 | `INVALID_CRON_EXPRESSION` | `[{ path: "cronExpr", message: "no future occurrence" }]` |

The `INVALID_CRON_EXPRESSION` bodies are identical to the ones `POST /api/schedules` returns
for the same rule.

## Layering

| Piece | Package / layer |
|---|---|
| `CronPreviewQuerySchema`, `CronPreviewResponseSchema` | `packages/contracts` (`src/schedules/cron-preview.ts`) |
| `PreviewCron` use case | `packages/application` (`src/use-cases/schedules/preview-cron.ts`) |
| `CronDescriber` port | `packages/application` (`src/ports/cron-describer.ts`) |
| `CronstrueDescriber` adapter | `packages/infrastructure` (`src/time/cronstrue-describer.ts`) |
| `CronPreviewController` (parse → `PreviewCron` → present) | `apps/api` (`src/schedules/cron-preview.controller.ts`) |
| wiring (`CRON_DESCRIBER`, `PreviewCron` via `useFactory`) | `apps/api` (`src/composition/schedules.module.ts`) |

## Documentation obligations (Definition of Done)

- OpenAPI: the path under tag `schedules`, plus the components `CronPreviewResponse` and
  `ErrorEnvelope` (`apps/api/src/http/openapi.ts`, `openapi-schemas.ts`).
- README: an API table row and a usage example.
- Bruno:
  - `api-collection/schedules/cron-preview.bru`;
  - `api-collection/errors/cron-preview-invalid.bru` (never-fires rule).
- `docs/api-contract.md` §3: the endpoint row and this section in brief.
