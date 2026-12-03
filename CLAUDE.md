# CLAUDE.md — Schedule Task Application

Full-stack scheduled-task system (NestJS API + worker, PostgreSQL, two interchangeable engines — BullMQ and DB polling — and a Vite + React dashboard), built with Clean Architecture and GitHub Spec Kit.

## Where things are

Read on demand — these are not auto-loaded.

| Need | File |
|---|---|
| Principles (authoritative) | `.specify/memory/constitution.md` |
| Active feature spec / plan / tasks | `specs/NNN-name/` |
| Assignment, assumptions, traceability | `docs/requirements.md` |
| Stack, repo layout, layers, allowed imports, "where does code go", engines, flows, config, testing | `docs/architecture.md` |
| Endpoints, payloads, error codes | `docs/api-contract.md` |
| Feature order and Spec Kit prompts | `docs/speckit-prompts.md` |

**Precedence:** constitution > active `specs/` > this file > `docs/`. Files in `docs/` are reference notes, not implementation requirements. On conflict, name it and ask (or `/speckit.clarify`) — never pick a side silently.

## Workflow

- Every feature: `/speckit.specify` → `/speckit.clarify` (if needed) → `/speckit.plan` → `/speckit.tasks` → `/speckit.analyze` (mandatory, fix CRITICAL/HIGH) → `/speckit.implement` ⇄ `/speckit.converge` until Converged. Commands may be named `/speckit-<name>` in some versions.
- No production code without the feature's `tasks.md` (trivial lint/typo fixes excepted). One feature at a time; tick tasks as you go.
- If the code shows the spec or plan is wrong: stop, propose the change, update the spec artifacts, then continue.
- Before writing code, state which package/layer it belongs to (`docs/architecture.md` §2).

## Commands

Scripts are created in `001-foundation`; keep this list accurate.

```bash
pnpm install
docker compose up -d postgres redis mailpit      # infra only
pnpm dev                                         # api + worker + web, watch mode
docker compose up --build                        # full stack (SCHEDULER_ENGINE=db to switch engine)
pnpm db:migrate && pnpm db:seed
pnpm db:migrate:dev                              # author a new migration (dev only)
pnpm lint && pnpm lint:arch && pnpm typecheck
pnpm test        # or test:unit | test:contract | test:integration | test:e2e
pnpm build                                       # every package and app, dependency order
pnpm format                                      # Prettier write
```

Dev URLs: API `:3000`, Swagger `/docs`, web `:5173`, Mailpit `:8025`.

## Definition of Done

- Matches its spec and `tasks.md` item
- `lint`, `lint:arch`, `typecheck` and `test` pass. The engine contract suite passes for **both** engines
- New behaviour is tested at the right layer; time-dependent logic uses `FakeClock`
- `docker compose up --build` still yields a healthy stack
- OpenAPI, README and the API collection reflect any endpoint change

## Guardrails

Ask before:
- changing the stack
- adding a dependency to `domain`/`application` or adding a new package
- changing the HTTP contract or DB schema beyond the active plan
- deleting or rewriting tests

Never:
- edit an applied migration
- send real email (use Mailpit)
- touch files outside `FILES_BASE_DIR`/`UPLOADS_DIR`
- commit `.env` or secrets
- copy the assignment text verbatim (it is classified)
- weaken tests, lint or the architecture rules to get green
- use `any`/`@ts-ignore` without a comment explaining why

Commits: Conventional Commits, small, ideally one task each.

## Spec Kit-managed content

If Spec Kit appends sections here (active technologies, recent changes), keep them below this heading and do not edit them by hand.
