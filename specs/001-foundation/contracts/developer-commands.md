# Contract: Developer commands (001)

Root `package.json` scripts that the README, CLAUDE.md and CI rely on (FR-002). Each one MUST
succeed on the delivered skeleton. CLAUDE.md's "Commands" section MUST match this table.

| Command | Does | Needs running infra |
|---|---|---|
| `pnpm install` | install all workspaces; `postinstall` runs `db:generate` | no |
| `pnpm dev` | api + worker (`node --watch`, source condition) and web (Vite) in parallel | postgres, redis (mailpit optional) |
| `pnpm build` | build every package and app in dependency order | no |
| `pnpm lint` | ESLint (all workspaces) + Prettier check | no |
| `pnpm lint:arch` | dependency-cruiser + architecture ESLint config | no |
| `pnpm typecheck` | `tsc --noEmit` in every workspace | no |
| `pnpm format` | Prettier write | no |
| `pnpm test` | all Vitest projects | Docker (Testcontainers) |
| `pnpm test:unit` | `unit` + `web` projects | no |
| `pnpm test:contract` | `contract` project | no |
| `pnpm test:integration` | `integration` project | Docker (Testcontainers) |
| `pnpm test:e2e` | `e2e` project | Docker (Testcontainers) |
| `pnpm db:generate` | generate the Prisma client | no |
| `pnpm db:migrate` | apply migrations (`migrate deploy`) | postgres |
| `pnpm db:migrate:dev` | author a new migration (dev only) | postgres |
| `pnpm db:seed` | idempotent seed (no data in 001) | postgres |

Compose entry points:

| Command | Result |
|---|---|
| `docker compose up --build` | six services, healthy; engine `bullmq` |
| `SCHEDULER_ENGINE=db docker compose up --build` | same, engine `db` |
| `docker compose up -d postgres redis mailpit` | infrastructure only, for `pnpm dev` |
