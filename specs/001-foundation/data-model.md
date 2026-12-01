# Data Model: Project Foundation (001)

This feature adds **no database tables**. The Prisma baseline migration is intentionally empty
(see [research.md R11](./research.md#r11-database-tooling-fr-003)).

The entities below are runtime and wire-level structures from the spec's Key Entities. Each one
lists its owning package/layer, its fields and its validation rules.

---

## 1. Configuration

**Layer**:
- schema and loader: `packages/infrastructure/src/config/`;
- typed value injected via the `APP_CONFIG` token in `apps/api` and `apps/worker`.

**Canonical source**: [contracts/configuration.md](./contracts/configuration.md) is the single
source for variables, types, ranges, defaults, required and secret flags. This section only
maps each variable to its typed field name in the loaded config object.

| Typed field | Variable |
|---|---|
| `nodeEnv` | `NODE_ENV` |
| `logLevel` | `LOG_LEVEL` |
| `logPretty` | `LOG_PRETTY` |
| `databaseUrl` | `DATABASE_URL` |
| `schedulerEngine` | `SCHEDULER_ENGINE` |
| `redisUrl` | `REDIS_URL` |
| `readinessCheckTimeoutMs` | `READINESS_CHECK_TIMEOUT_MS` |
| `shutdownGraceMs` | `SHUTDOWN_GRACE_MS` |
| `port` | `PORT` |
| `httpBodyLimitKb` | `HTTP_BODY_LIMIT_KB` |
| `heartbeatFile` | `WORKER_HEARTBEAT_FILE` |

**Rules**:
- **All issues at once**: validation collects every issue before failing (FR-012).
- **Cross-field rule**: `REDIS_URL` is required when `SCHEDULER_ENGINE=bullmq`. It is optional
  and unused when the engine is `db`.
- **Strings**: values are trimmed, and an empty string counts as "absent".
- **No values in errors**: issue messages never include the received value, for any variable
  (FR-013).
- **Immutable**: the result is frozen; it is never mutated after load.
- **Ignored variables**: variables that no schema defines are ignored, not rejected. The host
  environment has many unrelated variables.

**Failure output** (stderr, then exit code 78):

```text
{"level":"fatal","event":"config.invalid","service":"api","issues":[{"variable":"DATABASE_URL","reason":"required"},{"variable":"SCHEDULER_ENGINE","reason":"must be one of: bullmq, db"}],"msg":"Invalid configuration"}
Invalid configuration for service "api":
  - DATABASE_URL: required
  - SCHEDULER_ENGINE: must be one of: bullmq, db
```

---

## 2. Correlation Context

**Layer**:
- port `CorrelationContext`: `packages/application/src/ports/`;
- adapter `AlsCorrelationContext`: `packages/infrastructure/src/observability/`;
- HTTP binding: `apps/api` middleware;
- header name and pattern constants: `packages/contracts`.

| Field | Type | Rule |
|---|---|---|
| `correlationId` | string | Incoming: matches `^[A-Za-z0-9._-]{1,128}$`, otherwise discarded. Generated: UUID v7 |

**Lifecycle**:
- An id is bound at the start of a unit of work: an HTTP request now, run attempts from feature
  003.
- It is readable anywhere inside that unit through `currentId()`.
- It is unbound when the unit's async chain ends.
- Nested `run()` calls shadow the outer id for the inner scope only.

**Invariants**:
- Every HTTP response carries header `X-Correlation-Id`.
- Every error body's `error.correlationId` equals that header.

---

## 3. Error Envelope

**Layer**:
- schema `ErrorEnvelopeSchema` and type: `packages/contracts`;
- produced only by `apps/api`'s `AllExceptionsFilter`;
- consumed by `apps/web`'s `ApiError`.

```text
ErrorEnvelope {
  error: {
    code: ErrorCode            // UPPER_SNAKE_CASE, stable
    message: string            // human-readable; generic for 500
    details?: { path: string; message: string }[]
    correlationId: string
  }
}
```

**`ErrorCode` values in this feature**:

| Code | HTTP | Raised when |
|---|---|---|
| `VALIDATION_ERROR` | 400 | malformed JSON body; schema validation failure |
| `NOT_FOUND` | 404 | no route matches method + path |
| `PAYLOAD_TOO_LARGE` | 413 | body exceeds `HTTP_BODY_LIMIT_KB` |
| `SERVICE_UNAVAILABLE` | 503 | `/ready` with at least one check down |
| `INTERNAL_ERROR` | 500 | anything not mapped above |

**Rules**:
- `details` is omitted, not empty, when there is nothing to add.
- 500 responses never contain stack traces, error class names or upstream messages.

**Related domain type** (`packages/domain`): `DomainError` (abstract) with `code`, `message`,
optional `details`, optional `cause`. In this feature it has no concrete subclasses. Feature 002
adds them, together with entries in the api's `DOMAIN_ERROR_STATUS` map.

---

## 4. Health Report

**Layer**:
- ports `HealthIndicator` and `Clock`, and use case `CheckReadiness`: `packages/application`;
- indicators `PrismaHealthIndicator` and `RedisHealthIndicator`: `packages/infrastructure`;
- HTTP shapes `LivenessResponseSchema` and `ReadinessResponseSchema`: `packages/contracts`;
- endpoints: `apps/api` `HealthController`.

**`ReadinessResult`** (use-case output, internal):

| Field | Type | Rule |
|---|---|---|
| `ready` | boolean | `true` only if every check is `ok` |
| `checks` | `Record<"database" \| "engine", "ok" \| "down">` | one entry per registered indicator |
| `engine` | `"bullmq" \| "db"` | the configured engine |

**Check states**: each check ends in exactly one of two states.
- `ok`: the indicator resolved within `readinessCheckTimeoutMs`.
- `down`: the indicator rejected, or timed out. On timeout its `AbortSignal` is aborted.

**HTTP mapping**: [contracts/http-api.openapi.yaml](./contracts/http-api.openapi.yaml).
- Liveness 200: `{ status: "ok" }`
- Readiness 200: `{ status: "ready", checks: { database: "ok", engine: { name, status: "ok" } } }`
- Readiness 503: an `ErrorEnvelope` with `code: SERVICE_UNAVAILABLE`.
  - `details` has one entry per down check: `{ path: "checks.<name>", message: "down" }`.
  - The engine entry message is `"down (engine: <name>)"`.

---

## 5. Log Record

**Layer**:
- port `Logger`: `packages/application/src/ports/`;
- adapter `PinoLogger`: `packages/infrastructure/src/observability/`.

**Full schema and event catalogue**: [contracts/logging.md](./contracts/logging.md).

| Field | Type | Presence |
|---|---|---|
| `time` | ISO-8601 UTC string | always |
| `level` | label (`info`, `error`, …) | always |
| `service` | `api` \| `worker` | always |
| `event` | dotted lower-snake name, e.g. `http.request_completed` | always |
| `msg` | string | always (may equal the event) |
| `correlationId` | string | whenever inside a unit of work |
| *context fields* | e.g. `method`, `path`, `statusCode`, `durationMs`, `err` | per event |

**Rules**:
- One JSON object per line on stdout.
- Redacted paths are replaced with `"[REDACTED]"`.
- Error objects are serialized with `type`, `message`, `stack` (logs only, never responses).
