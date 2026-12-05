# Contract: Configuration additions (003)

These variables are added to the schemas in `packages/infrastructure/src/config/schema.ts`.
`.env.example` MUST list them, and the existing test that compares `.env.example` with the
schemas enforces this. Validation behaviour, exit code 78 and secret handling are unchanged
from [001 configuration](../../001-foundation/contracts/configuration.md).

| Variable | Services | Default | Rule | Used for |
|---|---|---|---|---|
| `SCHEDULER_ENGINE` (001) | api, worker | `bullmq` | `bullmq` \| `db` | Selects the engine for both the producer (api) and the consumer (worker) (FR-001). Unchanged |
| `REDIS_URL` (001) | api, worker | — | required when `bullmq` (001 rule) | BullMQ connections |
| `WORKER_CONCURRENCY` | worker | `5` | integer 1–100 | Max attempts in flight per worker (FR-006) |
| `RETRY_BASE_DELAY_MS` | worker | `2000` | integer 100–600000 | Backoff base (FR-019) |
| `RETRY_MAX_DELAY_MS` | worker | `60000` | integer 1000–3600000 | Backoff cap (FR-019) |
| `STALL_GRACE_MS` | worker | `30000` | integer 1000–600000 | Stalled threshold = timeout + grace (FR-025) |
| `RESYNC_INTERVAL_MS` | worker | `60000` | integer 1000–3600000 | Period of resync and stalled recovery; resync lookahead = 2 × this (FR-025, FR-027) |
| `MISFIRE_POLICY` | worker | `fire_once` | `fire_once` \| `skip` | FR-010 |
| `MISFIRE_THRESHOLD_MS` | worker | `60000` | integer 1000–86400000 | FR-010 |
| `DB_POLL_INTERVAL_MS` | worker | `1000` | integer 100–60000 | DB engine polling period (read only when `db`) |
| `DB_LEASE_MS` | worker | `60000` | integer 1000–3600000 | DB engine lease (read only when `db`) |
| `SHUTDOWN_GRACE_MS` (001) | worker | **`30000`** (was 10000) | integer 1000–120000 (unchanged) | Worker drain limit for in-flight attempts (FR-030). The api default stays 10000 |

Notes:
- The DB-engine variables are validated for both engine values, so the same `.env` works when
  the engine is switched.
- No api variable is added. The api's engine needs only `SCHEDULER_ENGINE` and `REDIS_URL`.
- Example reasons: `must be one of: fire_once, skip`, `must be an integer between 1 and 100`.

## Compose

- Worker `stop_grace_period: 40s`, i.e. `SHUTDOWN_GRACE_MS` (30 s) + the 5 s force margin + slack.
  The api keeps 15 s.
- No new service. The DB engine uses the existing `postgres`, and BullMQ the existing `redis`.

## Wiring

The worker composition root builds one frozen `ExecutionPolicy` (misfire, retry) and the
engine options from the loaded config. No code outside the composition roots reads these
values.
