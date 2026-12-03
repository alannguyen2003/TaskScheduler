# Contract: Configuration and process exit codes (001)

This is the authoritative list of environment variables read by `apps/api` and `apps/worker` in
this feature. `.env.example` MUST list exactly these keys, and a unit test enforces it.
Variables from `docs/architecture.md` §8 that are not listed here are added by the feature that
first reads them.

## Variables

| Variable | Services | Required | Default | Rule | Secret |
|---|---|---|---|---|---|
| `NODE_ENV` | api, worker | no | `development` | `development` \| `test` \| `production` | no |
| `LOG_LEVEL` | api, worker | no | `info` | `fatal` \| `error` \| `warn` \| `info` \| `debug` \| `trace` \| `silent` | no |
| `LOG_PRETTY` | api, worker | no | `false` | `true` \| `false`; human-readable output for local dev only | no |
| `DATABASE_URL` | api, worker | **yes** | — | `postgres://` or `postgresql://` URL | **yes** |
| `SCHEDULER_ENGINE` | api, worker | no | `bullmq` | `bullmq` \| `db` | no |
| `REDIS_URL` | api, worker | if `SCHEDULER_ENGINE=bullmq` | — | `redis://` or `rediss://` URL | **yes** |
| `READINESS_CHECK_TIMEOUT_MS` | api, worker | no | `2000` | integer 100–30000 | no |
| `SHUTDOWN_GRACE_MS` | api, worker | no | `10000` | integer 1000–120000 | no |
| `PORT` | api | no | `3000` | integer 1–65535 | no |
| `HTTP_BODY_LIMIT_KB` | api | no | `1024` | integer 1–10240 | no |
| `WORKER_HEARTBEAT_FILE` | worker | no | `<os tmpdir>/sta-worker.heartbeat` | absolute path | no |

Compose-only (read by `docker-compose.yml`, not by the services' schemas):
- `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`: the database container's credentials.
  The compose file builds `DATABASE_URL` from them for api and worker.

## Validation behaviour

- Validation runs in `main.ts` **before** the Nest application or context is created. Nothing
  listens or consumes before it passes.
- All issues are reported together, one line per variable: `NAME: reason`.
- Reasons never contain the received value. Example reasons:
  - `required`
  - `must be one of: bullmq, db`
  - `must be an integer between 1 and 65535`
  - `must be a postgres:// or postgresql:// URL`
  - `required when SCHEDULER_ENGINE=bullmq`
- Empty strings are treated as absent.
- Unknown variables are ignored.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Clean shutdown after `SIGTERM`/`SIGINT` within `SHUTDOWN_GRACE_MS` |
| `1` | Fatal runtime error (uncaught exception / unhandled rejection), or shutdown grace exceeded |
| `78` | Invalid configuration (`EX_CONFIG`); nothing was started |
| non-zero, from Node | Port already in use (`EADDRINUSE`), surfaced as a fatal log record and exit 1 |
