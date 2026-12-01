# Contract: Structured log records (001)

Every service writes **one JSON object per line to stdout**. Tests and operators may rely on the
fields and event names below. New events may be added. Existing names and fields do not change
without a spec change.

## Record schema

| Field | Type | Always | Notes |
|---|---|---|---|
| `time` | string (ISO-8601 UTC) | yes | the UTC timestamp required by spec FR-023, named `time` (Pino's default key) |
| `level` | string | yes | `trace` \| `debug` \| `info` \| `warn` \| `error` \| `fatal` |
| `service` | string | yes | `api` \| `worker` |
| `event` | string | yes | `area.action_in_snake_case` |
| `msg` | string | yes | human-readable; may repeat the event |
| `correlationId` | string | when inside a unit of work | injected automatically from the correlation context |
| `err` | object | on errors | `{ type, message, stack }`. Never sent to clients |
| other | per event | — | see the catalogue |

## Redaction

These paths are replaced with `"[REDACTED]"` wherever they appear:
- `req.headers.authorization`
- `req.headers.cookie`
- `req.headers["x-api-key"]`
- `*.password`
- `*.databaseUrl`
- `*.redisUrl`

Connection strings in startup summaries are logged with credentials masked:
`postgresql://app:****@postgres:5432/app`.

## Event catalogue (001)

| Event | Service | Level | Extra fields |
|---|---|---|---|
| `config.invalid` | api, worker | fatal | `issues: [{ variable, reason }]` (written before the logger exists; same shape) |
| `app.starting` | api, worker | info | `engine`, `nodeEnv`, `version` |
| `app.ready` | api | info | `port` |
| `app.listen_failed` | api | fatal | `err` (e.g. `EADDRINUSE`), `port`; followed by exit 1 |
| `app.ready` | worker | info | `engine`, `dependencies: { database, engine }` (`ok`/`down`) |
| `app.shutdown_started` | api, worker | info | `signal` |
| `app.shutdown_completed` | api, worker | info | `durationMs`, `forced: boolean` |
| `http.request_completed` | api | info (2xx–4xx), error (5xx) | `method`, `path`, `statusCode`, `durationMs` |
| `http.unhandled_error` | api | error | `err`, `method`, `path` |
| `http.unmapped_domain_error` | api | warn | `code` |
| `readiness.check_failed` | api, worker | warn | `check`, `reason` (`timeout` \| `error`), `err?` |
| `process.unhandled_rejection` | api, worker | fatal | `err` |
| `process.uncaught_exception` | api, worker | fatal | `err` |

## Guarantees tested

- Exactly one `http.request_completed` per HTTP request (FR-024).
- Every record emitted while handling a request has that request's `correlationId` (FR-022,
  SC-008).
- No record contains an unredacted value from the redaction list (FR-026).
