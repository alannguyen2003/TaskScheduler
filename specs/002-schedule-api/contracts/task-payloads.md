# Contract: Task payloads and request rules (002)

This is the single specification of the per-type payload rules (spec FR-009–FR-014). Two
places implement it:
- `packages/contracts`: the complete zod schemas, which report all violations;
- `packages/domain`: the invariant subset marked **D** below.

One fixture catalogue, `apps/api/src/schedules/invalid-payloads.fixture.ts`, is run against
both (research R2).

**Notation**:
- **C** = enforced in contracts; **D** = also enforced as a domain invariant.
- Unknown keys are refused at every object level (**C**).

## Request envelope (create and push)

| Field | Rule | Layer |
|---|---|---|
| `type` | required string. Not a string → `VALIDATION_ERROR`; unknown value → `UNSUPPORTED_TASK_TYPE` | C (api parser), D |
| `payload` | required object; per-type rules below | C, D |
| `scheduleAt` | ISO-8601 date-time with `Z` or an offset; normalized to UTC; must be > now (`SCHEDULE_IN_PAST`, checked in the use case) | C (format), use case (future) |
| `cronExpr` | string, 1–100 chars, exactly 5 whitespace-separated fields; parseable with a future occurrence (`INVALID_CRON_EXPRESSION`, checked in the use case) | C (field count), D (field count), use case |
| `timezone` | optional, only with `cronExpr`; an IANA name accepted by `Intl.DateTimeFormat`; default `DEFAULT_TIMEZONE` | C, adapter |
| exactly one of `scheduleAt` / `cronExpr` | both or neither → `VALIDATION_ERROR` (path `""`, message names both fields) | C, D |
| `maxAttempts` | optional integer 1–10 | C, D |
| `timeoutMs` | optional integer 1000–300000 | C, D |
| `idempotencyKey` (push body) / `Idempotency-Key` (create header) | `^[A-Za-z0-9._:-]{1,128}$`; required on push | C, D |
| `source` (push only) | `^[A-Za-z0-9._:-]{1,64}$`; required on push; refused on create | C, D |

**Cron field semantics**:
- standard 5-field `minute hour day-of-month month day-of-week`;
- allowed: lists, ranges, steps, and names (`MON`, `JAN`);
- day-of-week accepts 0 or 7 for Sunday;
- refused: macros (`@daily`), seconds or years fields, `?`, `L`, `W`, `#`;
- when both day-of-month and day-of-week are restricted, the expression fires when **either**
  matches (Vixie semantics).

## Path grammar (FILE_READ `path`, FILE_IMPORT `files[].path`) — C, D

A path is valid when **all** of these hold:
1. It is a string of 1–1024 characters with no control characters (U+0000–U+001F, U+007F).
2. It does not start with `/` or `\`, has no drive prefix (`^[A-Za-z]:`), and is not a UNC or
   device path (`\\`, `//`, `\\?\`).
3. After splitting on `/` and `\`, no segment equals `..`. Empty segments (`a//b`) and `.`
   segments are refused, so a path has one spelling.

Whether the file exists, and symlink escapes, are checked at execution (004), inside
`FILES_BASE_DIR`.

## `FILE_READ`

| Field | Rule | Default | Layer |
|---|---|---|---|
| `path` | path grammar | — | C, D |
| `encoding` | `utf8` \| `utf16le` \| `latin1` \| `ascii` | `utf8` | C |
| `previewChars` | integer 1–2000 | 500 | C |

## `FILE_IMPORT`

| Field | Rule | Default | Layer |
|---|---|---|---|
| `files` | array of 1..`MAX_IMPORT_FILES` (default 20) entries | — | C, D |
| `files[]` | exactly one of `{ fileRef }` or `{ path }` | — | C, D |
| `files[].fileRef` | `^upl_[0-9a-f]{32}$` (the upload id format feature 004 must issue) | — | C |
| `files[].path` | path grammar | — | C, D |
| duplicates | two entries with the same `fileRef`, or the same `path` (compared case-sensitively), are refused; path `files[i]` | — | C, D |
| `format` | `csv` \| `json` \| `auto` | `auto` | C |
| `dataset` | string 1–100 chars, no control characters | — | C |

## `FORM_FILL`

| Field | Rule | Layer |
|---|---|---|
| `template` | object `{ fields, output }` | C, D |
| `template.fields` | array of 1–100 field definitions | C, D |
| `fields[].key` | `^[A-Za-z_][A-Za-z0-9_]{0,63}$`; unique within `fields` | C, D |
| `fields[].type` | `string` \| `number` \| `boolean` \| `date` | C, D |
| `fields[].required` | boolean | C |
| `fields[].default` | optional; must match `type` | C |
| `template.output` | any JSON value; nesting depth ≤ 20 | C |
| placeholders | every occurrence of `{{key}}` inside any string value in `output` (object keys are not scanned; regex `\{\{([A-Za-z_][A-Za-z0-9_]{0,63})\}\}`, no inner whitespace) must name a defined field | C, D |
| `data` | object. Every field with `required: true` and no `default` is present. Every present value matches its field's `type`. Keys not in `fields` are refused | C |

**Type matching**:
- `string`: a JSON string;
- `number`: a finite JSON number;
- `boolean`: `true` or `false`;
- `date`: a string that is an ISO-8601 date (`YYYY-MM-DD`) or date-time with offset.

`null` is never accepted as a value. Leave the key out instead.

At execution, feature 004 re-checks `data` and reports `TEMPLATE_FIELD_MISSING` or
`TEMPLATE_FIELD_INVALID` (defence in depth).

## `EMAIL`

| Field | Rule | Default | Layer |
|---|---|---|---|
| `to` | array of 1–50 email addresses (`z.email()`) | — | C, D (count) |
| `cc`, `bcc` | optional arrays of 0–50 email addresses | `[]` | C, D (count) |
| `subject` | string of 1–200 characters, with no CR or LF | — | C |
| `body` | string of at most 102,400 bytes in UTF-8 | — | C |
| `isHtml` | boolean | `false` | C |

## Error detail paths

- Paths use the 001 format: `payload.to[1]`, `payload.template.fields[2].key`, and `""` for the
  root.
- Each violated rule produces one detail entry.
- Messages are short and in English, and never repeat more than 64 characters of the received
  value.

## Domain invariants (D), consolidated

`TaskPayload.of(type, value, limits)` guarantees:
- **Type**: the type is one of the four, checked by an exhaustive `switch`.
- **Paths**: every path matches the path grammar.
- **`FILE_IMPORT`**: 1 to `limits.maxImportFiles` files; each has exactly one of
  `fileRef`/`path`; no duplicates.
- **`FORM_FILL`**: 1 or more fields; keys valid and unique; every placeholder names a field.
- **`EMAIL`**: `to` has 1–50 entries; `cc` and `bcc` have at most 50 each.

Each violation becomes a detail entry of one `InvalidPayloadError`.
