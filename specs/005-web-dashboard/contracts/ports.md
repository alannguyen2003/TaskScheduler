# Ports and use case: cron preview

**Feature**: 005-web-dashboard | **Decisions**: research R2, R3

## `CronDescriber` (new port, `packages/application/src/ports/cron-describer.ts`)

```ts
/** Plain-words English description of a valid 5-field cron expression (005 research R2). */
export interface CronDescriber {
  /** Never throws. For input it cannot describe, returns the trimmed expression itself. */
  describe(expr: string): string;
}
export const CRON_DESCRIBER = Symbol("CRON_DESCRIBER");
```

| Implementation | Package | Notes |
|---|---|---|
| `CronstrueDescriber` | `infrastructure/src/time/cronstrue-describer.ts` | cronstrue 3: `use24HourTimeFormat: true`, `verbose: false`, `throwExceptionOnParseError: true`. A thrown error is caught → the expression is returned |
| `StubCronDescriber` | `application/src/testing/stub-cron-describer.ts` | `describe(expr)` → `"described: <expr>"`, or a scripted map |

**Contract suite** (`application/src/testing/cron-describer.contract.ts`), run against both
implementations:
1. A valid expression gives a non-empty string.
2. Garbage input (`"not a cron"`, `""`) does not throw and gives a string.
3. Outer whitespace does not change the result (`" 0 8 * * 1-5 "` ≡ `"0 8 * * 1-5"`).
4. The result is deterministic: the same input gives the same output.

The exact wording is checked only for `CronstrueDescriber`, in its unit test (data-model
§2.3).

## `PreviewCron` (new use case, `packages/application/src/use-cases/schedules/preview-cron.ts`)

```ts
export interface PreviewCronDeps {
  readonly cron: CronCalculator;
  readonly describer: CronDescriber;
  readonly clock: Clock;
}
export interface PreviewCronOptions { readonly defaultTimezone: string }
export interface PreviewCronInput { readonly cronExpr: string; readonly timezone?: string | undefined; readonly count: number }
export interface CronPreview {
  readonly cronExpr: string;
  readonly timezone: string;
  readonly description: string;
  readonly occurrences: readonly Date[];
}
export class PreviewCron {
  constructor(deps: PreviewCronDeps, options: PreviewCronOptions);
  execute(input: PreviewCronInput): CronPreview; // throws InvalidCronExpressionError
}
```

- It is synchronous: the ports involved are synchronous.
- It is a plain class with no decorators, wired in `apps/api` with `useFactory` (Constitution
  II).
- Its behaviour and invariants are in [data-model §1.1](../data-model.md#11-use-case-previewcron-application).

**Unit tests** (`preview-cron.unit.test.ts`, FakeClock, StubCronCalculator, StubCronDescriber):
- `count` occurrences, strictly increasing, the first after `now`;
- the default timezone applies when none is given;
- `syntax` and `no_future_occurrence` → `InvalidCronExpressionError` with the same details as
  `SubmitSchedule`;
- a calculator that runs out before `count` → `no future occurrence`;
- **parity**: for each fixture in data-model §2.1, `PreviewCron` and `CreateSchedule` at the
  same FakeClock instant agree on the first occurrence. The real `CronParserCalculator`
  contract fixtures are reused through the stub entries.
