# Contract: Architecture rules enforced by `pnpm lint:arch` (001)

These rules implement Constitution Principle I. Each rule name appears in failure output and has
exactly one fixture under `tooling/arch/fixtures/<rule-name>/`, which proves that the rule fires
(SC-002). Adding a rule without a fixture fails the test suite.

Paths are repository-relative. `@sta/*` imports resolve to `packages/*/src` (source condition).

## Import rules (dependency-cruiser)

| Rule name | From | Forbidden target | Spec ref |
|---|---|---|---|
| `domain-no-external` | `packages/domain` | any npm package, any Node core module (`fs`, `node:*`, …) | US3-AS2 |
| `domain-only-self` | `packages/domain` | any other workspace package or app | US3-AS2 |
| `application-only-domain` | `packages/application` | any workspace package except `packages/domain`; any app | US3-AS3 |
| `application-no-external` | `packages/application` | any npm package, any Node core module | US3-AS3 |
| `infrastructure-no-apps` | `packages/infrastructure` | `apps/*` | US3-AS4 |
| `infrastructure-no-contracts` | `packages/infrastructure` | `packages/contracts` | US3-AS4 |
| `contracts-no-backend` | `packages/contracts` | `packages/domain`, `packages/application`, `packages/infrastructure`, `apps/*` | US3-AS5 |
| `contracts-only-zod` | `packages/contracts` | any npm package other than `zod`; any Node core module | US3-AS5 |
| `web-only-contracts` | `apps/web` | `packages/domain`, `packages/application`, `packages/infrastructure`, `apps/api`, `apps/worker` | US3-AS5 |
| `apps-not-web` | `apps/api`, `apps/worker` | `apps/web` | US3 (isolation) |
| `no-circular` | anywhere | any dependency cycle | US3-AS6 |

**Unresolvable imports count as external.** The external and layer rules are path-based
allow-lists. A bare import that the resolver cannot resolve, such as an undeclared or
unhoisted package under pnpm, keeps its bare name as its path. It is therefore still a
violation of the `*-no-external` / `contracts-only-zod` rules. Each pair of rules for a layer
is disjoint, so one violation trips exactly one rule.

**Exception**: test files (`*.test.ts`, `*.test.tsx`) may import `vitest` and the package's own
`src/testing` helpers. They are still subject to every layer rule. For example, a domain test
cannot import infrastructure.

This exception does **not** extend to helper files under `src/testing/**`, such as contract
suites, fakes and stubs. They ship in the package's `./testing` export and follow every layer
rule. Contract suites receive the test API (`{ describe, it, expect }`) as a parameter
instead of importing `vitest`.

## Syntax rules (ESLint, `eslint.arch.config.mjs`), scoped to `packages/domain/src` and `packages/application/src`

| Rule name | Forbidden | Allowed | Spec ref |
|---|---|---|---|
| `no-process-access` | any reference to the global `process` (including `process.env`) | — | US3-AS2, FR-015 |
| `no-clock-read` | `Date.now()`, `new Date()` with no arguments, `performance.now()` | `new Date(value)` (conversion, not a clock read) | US3-AS2 |

## Failure output

dependency-cruiser and ESLint both print the file, the forbidden target or syntax, and the rule
name. `pnpm lint:arch` exits non-zero on any error-severity violation.
