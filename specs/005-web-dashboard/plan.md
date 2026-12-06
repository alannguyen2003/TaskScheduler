# Implementation Plan: Web Dashboard

**Branch**: `005-web-dashboard` | **Date**: 2026-12-06 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/005-web-dashboard/spec.md`

## Summary

The web app becomes an operator dashboard with four screens on the existing Vite + React
shell:
- the schedules list;
- schedule detail, with runs, attempts, results and lifecycle actions;
- the create form, which adapts to task type and timing;
- the push simulator.

**Backend change**: one read-only endpoint, **`GET /api/cron-preview`** (Clarifications Q1).
- It is served by a new `PreviewCron` use case. The use case reuses the existing
  `CronCalculator` port and the same `nextAfter(expr, tz, now)` call that creation makes, so
  the preview's first time equals the created `nextRunAt` (SC-006, R1, R3).
- A new `CronDescriber` port on **cronstrue** supplies the plain-words description. The form
  preview and the detail screen use it, so the wording has one source (R2).

**Web**:
- Feature folders `schedules-list`, `schedule-detail`, `create-schedule` and
  `push-simulator`.
- A `shared/schedule-form/` folder holds the fields used by both create and the simulator.
- One http client gains `requestWithMeta` (R15).
- Per-resource services, a query-key factory, TanStack Query and TanStack Table.
- React Hook Form with a resolver that maps form values to the request and validates with
  the **contracts** schemas (R6).
- Polling follows one "work in progress" rule:
  - every 3 s only while a run is running, or is due and has not started;
  - a single wake-up at the next due time;
  - nothing while idle or while the tab is hidden (R9).
- Schedule content is only ever rendered as text, and a lint rule bans the escape hatches
  (R12).
- The create form sends a per-form `Idempotency-Key` (R7).
- The simulator decides each outcome only from the HTTP answer (R11).

All decisions are in [research.md](./research.md) (R1–R18).

## Technical Context

**Language/Version**: TypeScript 6.0 (strict) on Node.js 22 LTS, ESM; React 19 in the
browser. Unchanged.

**Primary Dependencies**: the 001–004 stack. New:
- `apps/web`:
  - **react-hook-form ^7**;
  - **@tanstack/react-table ^8**;
  - **radix-ui ^1** (shadcn primitives);
  - **sonner ^2** (shadcn toast).
- `packages/infrastructure`: **cronstrue ^3**.

Each has its reason in R4. Nothing is added to `domain`, `application` or `contracts`.

**Storage**: no change. No table, column or migration. The dashboard stores nothing.

**Testing**: the Vitest projects from 001.
- `unit`: contracts schemas, `PreviewCron` (FakeClock, parity with `CreateSchedule`),
  `CronstrueDescriber`.
- `contract`: `CronDescriber`, against the stub and cronstrue.
- `e2e`: `apps/api/test/cron-preview.e2e.test.ts`, with an injected FakeClock, the fixture
  set and the refusals.
- `web` (jsdom, Testing Library, user-event, fake timers): pure libs, services with the fetch
  stub, and the key components.
- No browser e2e tool (R14). The success criteria that need a person are in
  [quickstart.md](./quickstart.md) §2.

**Target Platform**: evergreen desktop browsers, at least 1,280 px wide, served by nginx in
compose and by Vite in dev. The API runs in Linux containers. No compose change is needed:
`/api/cron-preview` is already under the proxied `/api` prefix.

**Project Type**: web application (monorepo: api, worker, web, layer packages).

**Performance Goals**:
- status changes are visible within 5 s while work is in progress: 3 s polling (SC-004);
- 0 requests while idle (SC-005);
- the preview appears within about 1 s of a typing pause: 400 ms debounce plus one GET.

**Constraints**:
- `apps/web` imports only `@sta/contracts` (`web-only-contracts`);
- no `fetch` in components;
- no fetching in effects;
- times are sent in UTC and shown in the browser zone;
- no HTML rendering of schedule content;
- the HTTP contract changes only by the one endpoint;
- existing response shapes are unchanged.

**Scale/Scope**:
- 4 screens, 4 feature folders and 1 shared form folder;
- 3 new service modules (schedules, files, cron);
- about 12 shadcn components;
- 1 endpoint, 1 use case, 1 port + adapter, 2 contracts schemas;
- 5 dependencies;
- 2 Bruno requests.

No NEEDS CLARIFICATION items remain. Two library details are pinned by spikes in the first
task of their area:
- cronstrue 3 wording for the fixture rules (R2);
- `useBlocker` in React Router 8 (R16).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | How this plan complies | Pre | Post |
|---|---|---|---|---|
| I | Clean Architecture | `PreviewCron` and the `CronDescriber` port are in `application`, which uses only `domain` (`InvalidCronExpressionError`). cronstrue is only in `infrastructure`. The two new schemas in `contracts` use only zod. `apps/web` imports only `@sta/contracts` (`web-only-contracts` rule, unchanged). `lint:arch` is unchanged and must stay green | ✅ | ✅ |
| II | Ports and Adapters | The description goes through `CronDescriber` + DI token, and time through `Clock`. `PreviewCron` is a plain class wired with `useFactory`. `CronPreviewController` only parses with `CronPreviewQuerySchema`, calls the use case and presents. `InvalidCronExpressionError` maps to HTTP only in `apps/api` (existing map) | ✅ | ✅ |
| III | PostgreSQL Is the Source of Truth | The preview is computed and stores nothing. The dashboard keeps no state that the server does not hold. Idempotency stays in the database: the create form and the simulator only send keys | ✅ | ✅ |
| IV | Interchangeable Engines | No engine code changes. The dashboard is engine-agnostic, and the quickstart runs it on both engines. The engine contract suites stay in `pnpm test` | ✅ | ✅ |
| V | Test-First Where It Matters | `PreviewCron` unit tests with FakeClock and parity with `CreateSchedule`. A `CronDescriber` contract suite over both implementations. Api e2e with FakeClock. Web logic is pure functions with unit tests (work-in-progress, list params, `toRequest`, path mapping, summary). Components are tested with fake timers. No test, lint or arch rule is weakened | ✅ | ✅ |
| VI | Observability and Error Discipline | The endpoint uses the envelope, existing codes and the correlation id. It gets request logging and needs no new event. The web shows every error's code and correlation id, and never stacks or raw bodies (FR-004, R15). The simulator shows each request's correlation id | ✅ | ✅ |
| VII | Safety | Hostile content is rendered as text only, with a lint ban on `dangerouslySetInnerHTML` and `srcDoc` (R12, SC-012). The simulator's sample email goes to `example.test`, captured by Mailpit. No secrets and no new configuration. Query input is validated by contracts schemas. Upload limits are unchanged and enforced by the server | ✅ | ✅ |
| VIII | Simplicity | One endpoint, with its stated reason (R1). One port (R2). Five dependencies, each with a reason (R4). Rejected on purpose: a date library, a resolvers package, msw, Playwright, SSE and a sanitizer. No new package and no new config variable | ✅ | ✅ |
| IX | Frontend Discipline | Feature folders, plus `shared/` only for code used by two or more features (`schedule-form`, preview hook, work-in-progress, UI). One http client and per-resource services. TanStack Query with a key factory. Forms validated with contracts zod schemas. No effect-based fetching, gated queries (`enabled`), targeted invalidation. Polling only while a run is non-terminal **and due**, and the tab is visible (stricter than required). Times are sent in UTC and shown in the browser zone | ✅ | ✅ |
| — | Tech and Ops constraints | The stack is unchanged: shadcn/ui's Radix primitives and toast are part of shadcn/ui, and cronstrue is a formatting library. Compose stays healthy. No migration. OpenAPI, README and Bruno get the endpoint | ✅ | ✅ |
| — | Workflow gates | A layer is stated for every unit (Project Structure). Next come `/speckit-tasks` and `/speckit-analyze` | ✅ | ✅ |

**Result**: PASS (pre-research) and PASS (post-design). There are no violations, so Complexity
Tracking is empty.

### Notes

- **HTTP contract change**: `GET /api/cron-preview` is the only one. It was approved in
  Clarifications Q1, and its reason is recorded in R1.
- **Reference-doc deviations**: see R18. A task updates `docs/architecture.md` §10 and §11,
  and `docs/api-contract.md` §3.
- **Changes to existing code** (all additive):
  - `http-client.ts` gains `requestWithMeta` and FormData handling, and `request` keeps its
    signature (R15);
  - `query-keys.ts` gains `scheduleKeys` and `cronKeys`;
  - `layout.tsx` gets real navigation and `router.tsx` real routes;
  - `providers.tsx` adds `<Toaster>`;
  - `SchedulesModule` wires `CRON_DESCRIBER` and `PreviewCron`, using `CRON_CALCULATOR` from
    `SchedulingModule` (already exported);
  - `requests.ts` exports its timezone and cron-expression rules for reuse, without changing
    behaviour;
  - `eslint.config.mjs` gains the `apps/web` restriction.
- **Choice left to the user**: browser e2e (Playwright) is not planned (R14). Adding it would
  be a stack change, recorded here if requested.
- **Branch**: the working tree is on `main`, and `005-web-dashboard` does not exist yet.
  Creating it is the first task.

## Project Structure

### Documentation (this feature)

```text
specs/005-web-dashboard/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R18
├── data-model.md        # Phase 1: cron preview model, fixtures, form values, list state, WIP rule, simulation
├── quickstart.md        # Phase 1: automated gates + manual walkthrough per success criterion
├── contracts/
│   ├── http-cron-preview.md   # GET /api/cron-preview
│   ├── ports.md               # CronDescriber + PreviewCron
│   └── web-ui.md              # routes, services, query keys, refresh rules, screen behaviour, lint guard
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks; not created here)
```

### Source Code (repository root)

Each entry is annotated with its **package/layer** (Constitution workflow gate). Only new or
changed files are listed.

```text
packages/
  application/                    # LAYER: application (depends on domain only)
    src/ports/cron-describer.ts              # CronDescriber + CRON_DESCRIBER (R2)
    src/use-cases/schedules/preview-cron.ts  # PreviewCron (R3)
    src/use-cases/schedules/preview-cron.unit.test.ts   # incl. parity with CreateSchedule (SC-006)
    src/testing/stub-cron-describer.ts
    src/testing/cron-describer.contract.ts   # + stub-cron-describer.contract.test.ts
    src/index.ts, src/testing/index.ts
  infrastructure/                 # LAYER: infrastructure (adapters)
    src/time/cronstrue-describer.ts          # cronstrue 3 adapter (R2)
    src/time/cronstrue-describer.unit.test.ts       # pinned wording spike (data-model §2.3)
    src/time/cronstrue-describer.contract.test.ts   # CronDescriber contract
    src/index.ts
    package.json                             # + cronstrue
  contracts/                      # LAYER: contracts (zod only)
    src/schedules/cron-preview.ts            # CronPreviewQuerySchema, CronPreviewResponseSchema
    src/schedules/cron-preview.unit.test.ts
    src/schedules/requests.ts                # export TimezoneSchema / CronExprSchema (no behaviour change)
    src/index.ts

apps/
  api/                            # COMPOSITION ROOT (NestJS HTTP)
    src/schedules/cron-preview.controller.ts # GET /api/cron-preview → PreviewCron → present
    src/schedules/presenters.ts              # + presentCronPreview
    src/composition/schedules.module.ts      # CRON_DESCRIBER (CronstrueDescriber), PreviewCron via useFactory
    src/http/openapi.ts, openapi-schemas.ts  # path + CronPreviewResponse component
    src/http/openapi.unit.test.ts            # path listed
    test/cron-preview.e2e.test.ts            # fixtures, refusals, parity with POST /api/schedules (FakeClock)
  web/                            # LAYER: web app (imports only @sta/contracts)
    package.json                             # + react-hook-form, @tanstack/react-table, radix-ui, sonner
    src/app/router.tsx                       # routes (web-ui §1)
    src/app/layout.tsx                       # navigation + readiness
    src/app/providers.tsx                    # + Toaster
    src/services/http-client.ts              # + requestWithMeta, FormData (R15)
    src/services/schedules.service.ts        # list, get, runs, pause/resume/cancel, create, pushOnce
    src/services/files.service.ts            # uploadFiles
    src/services/cron.service.ts             # previewCron
    src/services/query-keys.ts               # + scheduleKeys, cronKeys
    src/services/*.test.ts
    src/shared/ui/                           # shadcn: table, input, textarea, label, select, checkbox, dialog,
                                             #   alert-dialog, collapsible, tooltip, sonner, skeleton;
                                             #   status-badge, code-block, copy-button, error-state
    src/shared/lib/time.ts, labels.ts, error-message.ts, work-in-progress.ts (+ tests)
    src/shared/hooks/use-debounced-value.ts, use-cron-preview.ts
    src/shared/schedule-form/                # used by create-schedule and push-simulator
      form-values.ts                         # values model + defaults per type (data-model §3)
      to-request.ts                          # values → contracts request (+ test)
      issue-paths.ts                         # issuePathToField (+ test)
      resolver.ts                            # UI-only checks + contracts schema validation (+ test)
      components/TaskTypeFields.tsx, FileReadFields.tsx, FileImportFields.tsx, FormFillFields.tsx,
                 EmailFields.tsx, TimingFields.tsx, CronPreview.tsx, AdvancedFields.tsx
      components/*.test.tsx
    src/features/schedules-list/
      pages/SchedulesListPage.tsx
      components/FiltersBar.tsx, SchedulesTable.tsx, Pagination.tsx
      hooks/use-schedules-list.ts
      lib/list-params.ts                     # parseListParams / toSearchParams (+ test)
      *.test.tsx
    src/features/schedule-detail/
      pages/ScheduleDetailPage.tsx
      components/ScheduleHeader.tsx, LifecycleActions.tsx, DefinitionCard.tsx, PayloadView.tsx,
                 RunsTable.tsx, AttemptsTable.tsx, ResultViewer.tsx
      hooks/use-schedule.ts, use-runs.ts, use-lifecycle-action.ts
      lib/action-availability.ts             # data-model §6 (+ test)
      *.test.tsx                             # incl. safe rendering (SC-012), polling with fake timers
    src/features/create-schedule/
      pages/CreateSchedulePage.tsx
      hooks/use-create-schedule.ts           # idempotency key per form (R7)
      hooks/use-leave-guard.ts               # useBlocker + beforeunload (R16)
      *.test.tsx
    src/features/push-simulator/
      pages/PushSimulatorPage.tsx
      components/SimulatorControls.tsx, ResultsTable.tsx, SimulationSummary.tsx
      hooks/use-push-simulation.ts
      lib/simulation.ts                      # summarize, outcome derivation (+ test)
      *.test.tsx
  # apps/worker: unchanged

eslint.config.mjs                            # apps/web: no-restricted-syntax (dangerouslySetInnerHTML, srcDoc)
README.md                                    # Dashboard section, cron-preview endpoint
api-collection/schedules/cron-preview.bru, api-collection/errors/cron-preview-invalid.bru
docs/architecture.md (§10, §11), docs/api-contract.md (§3)   # R18 deviations
```

**Structure Decision**: this is the existing monorepo layout. No new package is added. The web
follows `docs/architecture.md` §10's feature folders, plus `shared/schedule-form/` because two
features use it (Constitution IX). On the backend, the use case sits next to the other schedule
use cases, the adapter next to `CronParserCalculator` in `infrastructure/src/time/`, and the
controller next to `SchedulesController`.

## Phase outputs

- **Phase 0**: [research.md](./research.md). All unknowns are resolved (R1–R18).
- **Phase 1**:
  - [data-model.md](./data-model.md);
  - [contracts/](./contracts/): the HTTP endpoint, ports and use case, the UI contract;
  - [quickstart.md](./quickstart.md).
- **Agent context**: no Spec Kit agent-context script is installed. The "Commands" section of
  CLAUDE.md is unchanged, because no root scripts are added.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations. This section is intentionally empty.
