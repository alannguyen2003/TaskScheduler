// The shared invalid-payload catalogue (SC-002; research R2 as amended). It lives in apps/api
// because only here may one file import both `@sta/contracts` and `@sta/domain` (lint:arch).
// payload-catalogue.unit.test.ts runs every case against the contracts request schema (all of
// `expectedPaths`, at once) and against `TaskPayload.of` (rejects if and only if `domainRejects`).
import type { TaskType } from "@sta/domain";

export interface InvalidPayloadCase {
  readonly name: string;
  readonly type: TaskType;
  readonly payload: unknown;
  /** Every detail path the contracts schema must report, in envelope format. */
  readonly expectedPaths: readonly string[];
  /** Whether the domain invariants (task-payloads.md, D) also refuse it. */
  readonly domainRejects: boolean;
}

const ref = (hex: string) => `upl_${hex.repeat(32)}`;
const addresses = (count: number) => Array.from({ length: count }, (_, i) => `user${i}@example.test`);
const files = (count: number) => Array.from({ length: count }, (_, i) => ({ path: `in/${i}.csv` }));

const email = { to: ["ops@example.test"], subject: "Hi", body: "x" };
const nameField = { key: "name", type: "string", required: true };
const form = (template: unknown, data: unknown = { name: "A" }) => ({ template, data });
const template = (fields: unknown[], output: unknown = { hello: "{{name}}" }) => ({ fields, output });

export const VALID_PAYLOADS: Readonly<Record<TaskType, readonly unknown[]>> = {
  FILE_READ: [{ path: "reports/a.csv" }, { path: "dir\\b.txt", encoding: "latin1", previewChars: 2000 }],
  FILE_IMPORT: [
    { files: [{ fileRef: ref("a") }, { path: "in/a.csv" }], format: "csv", dataset: "Q4" },
    { files: files(20) },
  ],
  FORM_FILL: [
    form(template([nameField])),
    form(
      template(
        [
          nameField,
          { key: "amount", type: "number", required: true, default: 0 },
          { key: "due", type: "date", required: false },
        ],
        { lines: [{ text: "{{name}} owes {{amount}} by {{due}}" }] },
      ),
      { name: "A", due: "2026-12-31" },
    ),
  ],
  EMAIL: [email, { ...email, cc: addresses(50), bcc: [], isHtml: true, body: "a".repeat(102_400) }],
};

/**
 * Form values whose type check must agree between contracts and the domain (004 research R10),
 * on top of every value in the FORM_FILL cases: date edges first, then the other types.
 */
export const FORM_VALUE_SAMPLES: readonly unknown[] = [
  "2026-12-05",
  "2024-02-29",
  "2026-02-29",
  "2026-13-01",
  "2026-04-31",
  "2026-00-10",
  "2026-12-00",
  "2026-12-05T08:00:00+07:00",
  "2026-12-05T08:00:00Z",
  "2026-12-05T08:00:00.123Z",
  "2026-12-05T08:00:00.1234567-23:59",
  "2026-12-05T08:00Z",
  "2026-12-05T08:00:00",
  "2026-12-05T08:00:00+0700",
  "2026-12-05T08:00:00+07",
  "2026-12-05T24:00:00Z",
  "2026-12-05T08:60:00Z",
  "2026-12-05T08:00:60Z",
  "2026-12-05T08:00:00+24:00",
  "2026-12-05 08:00:00Z",
  "2026-12-05t08:00:00z",
  "20261205",
  "",
  "text",
  0,
  -1.5,
  1e21,
  true,
  false,
  null,
  [],
  {},
];

export const INVALID_PAYLOADS: readonly InvalidPayloadCase[] = [
  // ---- FILE_READ --------------------------------------------------------------------------------
  {
    name: "absolute path",
    type: "FILE_READ",
    payload: { path: "/etc/passwd" },
    expectedPaths: ["payload.path"],
    domainRejects: true,
  },
  {
    name: "traversal",
    type: "FILE_READ",
    payload: { path: "../../etc/passwd" },
    expectedPaths: ["payload.path"],
    domainRejects: true,
  },
  {
    name: "drive prefix",
    type: "FILE_READ",
    payload: { path: "C:\\Windows\\win.ini" },
    expectedPaths: ["payload.path"],
    domainRejects: true,
  },
  {
    name: "UNC path",
    type: "FILE_READ",
    payload: { path: "\\\\server\\share\\x" },
    expectedPaths: ["payload.path"],
    domainRejects: true,
  },
  {
    name: "device path",
    type: "FILE_READ",
    payload: { path: "\\\\?\\C:\\x" },
    expectedPaths: ["payload.path"],
    domainRejects: true,
  },
  {
    name: "empty path",
    type: "FILE_READ",
    payload: { path: "" },
    expectedPaths: ["payload.path"],
    domainRejects: true,
  },
  {
    name: "control character",
    type: "FILE_READ",
    payload: { path: "a\u0000b" },
    expectedPaths: ["payload.path"],
    domainRejects: true,
  },
  {
    name: "empty segment",
    type: "FILE_READ",
    payload: { path: "a//b" },
    expectedPaths: ["payload.path"],
    domainRejects: true,
  },
  {
    name: "missing path",
    type: "FILE_READ",
    payload: {},
    expectedPaths: ["payload.path"],
    domainRejects: true,
  },
  {
    name: "non-string path",
    type: "FILE_READ",
    payload: { path: 42 },
    expectedPaths: ["payload.path"],
    domainRejects: true,
  },
  {
    name: "unknown encoding",
    type: "FILE_READ",
    payload: { path: "a", encoding: "ebcdic" },
    expectedPaths: ["payload.encoding"],
    domainRejects: false,
  },
  {
    name: "preview of 0",
    type: "FILE_READ",
    payload: { path: "a", previewChars: 0 },
    expectedPaths: ["payload.previewChars"],
    domainRejects: false,
  },
  {
    name: "preview too large and an unknown field",
    type: "FILE_READ",
    payload: { path: "a", previewChars: 2001, mode: "fast" },
    expectedPaths: ["payload.previewChars", "payload"],
    domainRejects: false,
  },

  // ---- FILE_IMPORT ------------------------------------------------------------------------------
  {
    name: "no files",
    type: "FILE_IMPORT",
    payload: { files: [] },
    expectedPaths: ["payload.files"],
    domainRejects: true,
  },
  {
    name: "files missing",
    type: "FILE_IMPORT",
    payload: {},
    expectedPaths: ["payload.files"],
    domainRejects: true,
  },
  {
    name: "21 files",
    type: "FILE_IMPORT",
    payload: { files: files(21) },
    expectedPaths: ["payload.files"],
    domainRejects: true,
  },
  {
    name: "entry with both fileRef and path",
    type: "FILE_IMPORT",
    payload: { files: [{ fileRef: ref("b"), path: "a" }] },
    expectedPaths: ["payload.files[0]"],
    domainRejects: true,
  },
  {
    name: "empty entry",
    type: "FILE_IMPORT",
    payload: { files: [{}] },
    expectedPaths: ["payload.files[0]"],
    domainRejects: true,
  },
  {
    name: "malformed upload reference",
    type: "FILE_IMPORT",
    payload: { files: [{ fileRef: "upl_XYZ" }] },
    expectedPaths: ["payload.files[0].fileRef"],
    domainRejects: false,
  },
  {
    name: "traversal in an entry",
    type: "FILE_IMPORT",
    payload: { files: [{ path: "in/../../secret" }] },
    expectedPaths: ["payload.files[0].path"],
    domainRejects: true,
  },
  {
    name: "duplicate path",
    type: "FILE_IMPORT",
    payload: { files: [{ path: "in/a.csv" }, { path: "in/a.csv" }] },
    expectedPaths: ["payload.files[1]"],
    domainRejects: true,
  },
  {
    name: "duplicate reference",
    type: "FILE_IMPORT",
    payload: { files: [{ fileRef: ref("c") }, { fileRef: ref("c") }] },
    expectedPaths: ["payload.files[1]"],
    domainRejects: true,
  },
  {
    name: "unknown format",
    type: "FILE_IMPORT",
    payload: { files: files(1), format: "xml" },
    expectedPaths: ["payload.format"],
    domainRejects: false,
  },
  {
    name: "empty dataset",
    type: "FILE_IMPORT",
    payload: { files: files(1), dataset: "" },
    expectedPaths: ["payload.dataset"],
    domainRejects: false,
  },
  {
    name: "unknown field in an entry",
    type: "FILE_IMPORT",
    payload: { files: [{ path: "a", size: 1 }] },
    expectedPaths: ["payload.files[0]"],
    domainRejects: false,
  },

  // ---- FORM_FILL --------------------------------------------------------------------------------
  {
    name: "no fields",
    type: "FORM_FILL",
    payload: form(template([], "x"), {}),
    expectedPaths: ["payload.template.fields"],
    domainRejects: true,
  },
  {
    name: "duplicate key",
    type: "FORM_FILL",
    payload: form(template([nameField, { ...nameField, required: false }])),
    expectedPaths: ["payload.template.fields[1].key"],
    domainRejects: true,
  },
  {
    name: "invalid key",
    type: "FORM_FILL",
    payload: form(template([{ key: "9lives", type: "string", required: false }], "x"), {}),
    expectedPaths: ["payload.template.fields[0].key"],
    domainRejects: true,
  },
  {
    name: "unknown field type",
    type: "FORM_FILL",
    payload: form(template([{ ...nameField, type: "text" }])),
    expectedPaths: ["payload.template.fields[0].type"],
    domainRejects: true,
  },
  {
    name: "placeholder without a field",
    type: "FORM_FILL",
    payload: form(template([nameField], "{{name}} {{ghost}}")),
    expectedPaths: ["payload.template.output"],
    domainRejects: true,
  },
  {
    name: "template missing",
    type: "FORM_FILL",
    payload: { data: {} },
    expectedPaths: ["payload.template"],
    domainRejects: true,
  },
  {
    name: "default of the wrong type",
    type: "FORM_FILL",
    payload: form(template([{ key: "n", type: "number", required: false, default: "zero" }], "x"), {}),
    expectedPaths: ["payload.template.fields[0].default"],
    domainRejects: false,
  },
  {
    name: "required data missing",
    type: "FORM_FILL",
    payload: form(template([nameField]), {}),
    expectedPaths: ["payload.data.name"],
    domainRejects: false,
  },
  {
    name: "data of the wrong type",
    type: "FORM_FILL",
    payload: form(template([nameField, { key: "age", type: "number", required: false }]), {
      name: "A",
      age: "ten",
    }),
    expectedPaths: ["payload.data.age"],
    domainRejects: false,
  },
  {
    name: "data key not in the template",
    type: "FORM_FILL",
    payload: form(template([nameField]), { name: "A", extra: 1 }),
    expectedPaths: ["payload.data.extra"],
    domainRejects: false,
  },
  {
    name: "null data value",
    type: "FORM_FILL",
    payload: form(template([nameField]), { name: null }),
    expectedPaths: ["payload.data.name"],
    domainRejects: false,
  },
  {
    name: "field without its required flag",
    type: "FORM_FILL",
    payload: form(template([{ key: "name", type: "string" }])),
    expectedPaths: ["payload.template.fields[0].required"],
    domainRejects: false,
  },

  // ---- EMAIL ------------------------------------------------------------------------------------
  {
    name: "no recipients",
    type: "EMAIL",
    payload: { ...email, to: [] },
    expectedPaths: ["payload.to"],
    domainRejects: true,
  },
  {
    name: "to missing",
    type: "EMAIL",
    payload: { subject: "s", body: "b" },
    expectedPaths: ["payload.to"],
    domainRejects: true,
  },
  {
    name: "51 recipients",
    type: "EMAIL",
    payload: { ...email, to: addresses(51) },
    expectedPaths: ["payload.to"],
    domainRejects: true,
  },
  {
    name: "51 cc",
    type: "EMAIL",
    payload: { ...email, cc: addresses(51) },
    expectedPaths: ["payload.cc"],
    domainRejects: true,
  },
  {
    name: "invalid recipient",
    type: "EMAIL",
    payload: { ...email, to: ["nope"] },
    expectedPaths: ["payload.to[0]"],
    domainRejects: false,
  },
  {
    name: "invalid bcc",
    type: "EMAIL",
    payload: { ...email, bcc: ["a@"] },
    expectedPaths: ["payload.bcc[0]"],
    domainRejects: false,
  },
  {
    name: "empty subject",
    type: "EMAIL",
    payload: { ...email, subject: "" },
    expectedPaths: ["payload.subject"],
    domainRejects: false,
  },
  {
    name: "subject too long",
    type: "EMAIL",
    payload: { ...email, subject: "s".repeat(201) },
    expectedPaths: ["payload.subject"],
    domainRejects: false,
  },
  {
    name: "header injection in the subject",
    type: "EMAIL",
    payload: { ...email, subject: "Hi\r\nBcc: victim@example.test" },
    expectedPaths: ["payload.subject"],
    domainRejects: false,
  },
  {
    name: "body over 100 KB in UTF-8",
    type: "EMAIL",
    payload: { ...email, body: "é".repeat(51_201) },
    expectedPaths: ["payload.body"],
    domainRejects: false,
  },
  {
    name: "body missing",
    type: "EMAIL",
    payload: { to: email.to, subject: "s" },
    expectedPaths: ["payload.body"],
    domainRejects: false,
  },
  {
    name: "isHtml not a boolean",
    type: "EMAIL",
    payload: { ...email, isHtml: "yes" },
    expectedPaths: ["payload.isHtml"],
    domainRejects: false,
  },
  {
    name: "three violations at once (quickstart Q3)",
    type: "EMAIL",
    payload: { to: ["nope"], subject: "", body: "x", priority: 1 },
    expectedPaths: ["payload.to[0]", "payload.subject", "payload"],
    domainRejects: false,
  },
];
