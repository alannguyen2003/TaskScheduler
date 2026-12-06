# Sample read area

This directory is the worker's read area in the compose stack: it is mounted read-only at
`/data/files` (`FILES_BASE_DIR`). For `pnpm dev`, set `FILES_BASE_DIR` in `.env` to the absolute
path of this directory.

`FILE_READ` payloads and `FILE_IMPORT` path entries name files here by a path relative to this
directory, for example `{ "path": "reports/sample.csv" }`. Nothing outside it can be read,
including through links.

Samples are added by the stories of feature 004:

| Story | Files | Used by |
|---|---|---|
| US1 (file read) | `hello.txt` (3 lines, UTF-8, no final line break), `latin1.txt` (ISO-8859-1 bytes; read it with `"encoding": "latin1"`), `nested/notes.txt` | `api-collection/schedules/create-file-read.bru` |
| US4 (file import) | `customers.csv` (a header and 3 rows), `orders.json` (an array of 2 objects), `broken.csv` (row 2 has one value too many: `PARSE_ERROR`) | `api-collection/files/upload.bru` (as uploads), `FILE_IMPORT` path entries, `apps/worker/test/upload-import.e2e.test.ts` |

This README is itself a readable file (`{ "path": "README.md" }`).
