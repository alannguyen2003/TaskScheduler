# Contract: `TaskExecutor` (003; implemented for real in 004)

Declared in `packages/application/src/ports/task-executor.ts`.

```ts
interface ExecutionContext {
  readonly signal: AbortSignal;   // aborted on timeout (reason: TaskTimeoutError) or never
  readonly runId: string;
  readonly attempt: number;
}

interface TaskExecutor {
  readonly type: TaskType;
  /** Resolves with the run's result (stored as JSON). Rejects with TaskError on a classified failure. */
  execute(payload: TaskPayload, ctx: ExecutionContext): Promise<JsonValue>;
}

interface TaskExecutorRegistry {
  /** The executor for `type`. Every TaskType has one (checked when the worker starts). */
  get(type: TaskType): TaskExecutor;
}
```

## Obligations

| # | Obligation |
|---|---|
| X1 | Resolve with a JSON-serialisable result of at most 64 KB when serialised. A larger result is recorded as a failure, `EXECUTOR_ERROR`, permanent |
| X2 | Report a classified failure by rejecting with `TaskError { code, message, retryable }`. `code` is an upper-snake run-level code (`docs/api-contract.md` §5). `message` is at most 500 characters (longer messages are clipped) and contains no payload data |
| X3 | Any other rejection or throw is recorded as `EXECUTOR_ERROR`, retryable (FR-016) |
| X4 | Honour `signal`: stop work and settle promptly once it aborts. Executors that ignore it are tolerated (the attempt is still recorded as `TASK_TIMEOUT` at the deadline) but leak work, so 004 executors MUST honour it |
| X5 | Be safe to call again for the same run with a higher attempt number (a retry) |
| X6 | Never log the payload |

## Suite

`describeTaskExecutorContract(t, label, harness)` lives in `@sta/application/testing` and
imports nothing from vitest. The harness gives:

- `make()` → a `TaskExecutor`;
- `payload()` → a valid payload for its type;
- optionally `makeFailing(kind: "retryable" | "permanent")` and `makeSlow()`.

Checks:

- **X1**: the result survives a `JSON.stringify` round trip and is at most 64 KB;
- **X2**: a classified failure rejects with a `TaskError` whose `code` is UPPER_SNAKE and
  whose `message` is at most 500 characters;
- **X4**: when `makeSlow()` is given, the executor settles within 1 s of its signal aborting;
- **X5**: a second call for the same run with `attempt + 1` behaves like the first.

It runs against `StubTaskExecutor` (once per `TaskType`) and `ScriptedExecutor` (its
`succeed`, `failRetryable`, `failPermanent` and `hang` modes). `hangIgnoringSignal` breaks X4
on purpose and is excluded. Feature 004 runs the same suite against each real executor
(Constitution V).

## Implementations

| Implementation | Layer | Behaviour |
|---|---|---|
| `StubTaskExecutor` | application (`src/execution/`) | Production stand-in for all four types until 004: resolves at once with `{ "stub": true, "type", "runId", "attempt" }` (FR-031) |
| `MapTaskExecutorRegistry` | application (`src/execution/`) | Built in the worker composition root from a list of executors; throws at construction if a `TaskType` is missing or duplicated |
| `ScriptedExecutor` | application/testing | Per-call script: `succeed(result)`, `failRetryable(code)`, `failPermanent(code)`, `hang()`, `hangIgnoringSignal()`, `throwUnclassified(message)`; records each call's payload type, run id, attempt and signal (FR-032) |
