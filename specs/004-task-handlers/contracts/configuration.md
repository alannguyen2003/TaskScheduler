# Contract: Configuration additions (004)

These variables are added to `packages/infrastructure/src/config/schema.ts`. `.env.example`
MUST list them, and the existing schema-vs-example test enforces this. Validation, exit code
78 and secret handling are unchanged from 001.

| Variable | Services | Default | Rule | Used for |
|---|---|---|---|---|
| `FILES_BASE_DIR` | worker | `/data/files` | absolute path; must be an existing directory at startup (research R13) | Read area (FR-008) |
| `UPLOADS_DIR` | api, worker | `/data/uploads` | absolute path; existing directory, writable by the api | Upload area (FR-008, FR-035) |
| `MAX_UPLOAD_MB` | api, worker | `10` | integer 1–100 | Upload size limit (api); `FILE_TOO_LARGE` for path imports (worker) |
| `SMTP_HOST` | worker | `localhost` | hostname. When `NODE_ENV` ≠ `production`, it must be one of `localhost`, `127.0.0.1`, `::1`, `mailpit` (FR-032) | Mail server |
| `SMTP_PORT` | worker | `1025` | integer 1–65535 | Mail server |
| `SMTP_FROM` | worker | `scheduler@local.test` | an email address | Sender (FR-029) |
| `MAX_IMPORT_FILES` (002) | api | `20` | unchanged | Also the upload file-count limit (FR-013) |

Example reasons, which never echo the value:
- `must be an absolute path`;
- `directory does not exist`;
- `directory is not writable`;
- `must be a local mail host outside production (localhost, 127.0.0.1, ::1, mailpit)`.

## Compose

- `x-app-env` pins `SMTP_HOST: mailpit` and `SMTP_PORT: "1025"`. Container values always win
  over `.env`, as `DATABASE_URL` does.
- The worker mounts `./samples/files:/data/files:ro`. The api and the worker both mount the
  shared `uploads` named volume at `/data/uploads`. The `files` named volume is removed, and
  the api no longer mounts a read area, because it never reads one.
- The worker `depends_on: mailpit` (started).
- Both Dockerfiles create `/data/uploads` owned by `node` before `USER node`.

## Local development

For `pnpm dev`, set `FILES_BASE_DIR` and `UPLOADS_DIR` in `.env` to absolute paths, for
example `<repo>/samples/files` and `<repo>/.data/uploads`. An empty value means the container
default, and on a host that default fails the directory check with a clear message.
`/.data/` is git-ignored.

## Wiring

- **api**: `UPLOADS_DIR`, `MAX_UPLOAD_MB` and `MAX_IMPORT_FILES` configure the multer options
  (`MulterModule.registerAsync`) and the `UploadFiles` options.
- **worker**: the composition root builds `LocalFileStore` (both roots), `NodemailerMailer`
  (SMTP settings) and the import limit (`MAX_UPLOAD_MB × 2²⁰`).

No code outside the composition roots reads these values.
