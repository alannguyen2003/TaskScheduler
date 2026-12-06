import { isJsonObject, type JsonObject, type JsonValue } from "../../shared/canonical-json.js";
import type { TaskType } from "../task-type.js";
import type { TaskPayload } from "./task-payload.js";

// Typed, read-only views of a stored payload (specs/004-task-handlers research R2). Payloads are
// validated by contracts and the domain before they are stored, with their defaults applied, so a
// malformed value here is a programming error: it throws `TypeError`, which the executor reports
// as `EXECUTOR_ERROR` (003 X3). Defaults are applied again in case a stored row lacks one.

export const FILE_READ_ENCODINGS = ["utf8", "utf16le", "latin1", "ascii"] as const;
export type FileReadEncoding = (typeof FILE_READ_ENCODINGS)[number];

export const IMPORT_FORMATS = ["csv", "json", "auto"] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];

export const FORM_FIELD_TYPES = ["string", "number", "boolean", "date"] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

export interface FileReadView {
  readonly path: string;
  readonly encoding: FileReadEncoding;
  readonly previewChars: number;
}

export type ImportFileEntry =
  { readonly kind: "upload"; readonly fileRef: string } | { readonly kind: "path"; readonly path: string };

export interface FileImportView {
  readonly files: readonly ImportFileEntry[];
  readonly format: ImportFormat;
  readonly dataset?: string;
}

/** A form field. `default` is meaningful only when `hasDefault` (a `null` default is a default). */
export interface FormField {
  readonly key: string;
  readonly type: FormFieldType;
  readonly required: boolean;
  readonly hasDefault: boolean;
  readonly default?: JsonValue;
}

export interface FormTemplate {
  readonly fields: readonly FormField[];
  readonly output: JsonValue;
}

export interface FormFillView {
  readonly template: FormTemplate;
  readonly data: JsonObject;
}

export interface EmailView {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly body: string;
  readonly isHtml: boolean;
}

function malformed(type: TaskType, field: string): TypeError {
  return new TypeError(`Stored ${type} payload has a malformed ${field}`);
}

function valueOf(payload: TaskPayload, expected: TaskType): JsonObject {
  if (payload.type !== expected) {
    throw new TypeError(`Expected a ${expected} payload, got ${payload.type}`);
  }
  return payload.value;
}

function oneOf<T extends string>(values: readonly T[], value: JsonValue | undefined): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

function stringList(
  type: TaskType,
  field: string,
  value: JsonValue | undefined,
  fallback?: string[],
): string[] {
  if (value === undefined && fallback !== undefined) return fallback;
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) throw malformed(type, field);
  return value;
}

export function fileReadView(payload: TaskPayload): FileReadView {
  const value = valueOf(payload, "FILE_READ");
  const { path, encoding = "utf8", previewChars = 500 } = value;
  if (typeof path !== "string") throw malformed("FILE_READ", "path");
  if (!oneOf(FILE_READ_ENCODINGS, encoding)) throw malformed("FILE_READ", "encoding");
  if (typeof previewChars !== "number" || !Number.isInteger(previewChars) || previewChars < 1) {
    throw malformed("FILE_READ", "previewChars");
  }
  return { path, encoding, previewChars };
}

export function fileImportView(payload: TaskPayload): FileImportView {
  const value = valueOf(payload, "FILE_IMPORT");
  const { files, format = "auto", dataset } = value;
  if (!Array.isArray(files)) throw malformed("FILE_IMPORT", "files");
  const entries = files.map((entry): ImportFileEntry => {
    if (isJsonObject(entry) && typeof entry.fileRef === "string")
      return { kind: "upload", fileRef: entry.fileRef };
    if (isJsonObject(entry) && typeof entry.path === "string") return { kind: "path", path: entry.path };
    throw malformed("FILE_IMPORT", "files entry");
  });
  if (!oneOf(IMPORT_FORMATS, format)) throw malformed("FILE_IMPORT", "format");
  if (dataset !== undefined && typeof dataset !== "string") throw malformed("FILE_IMPORT", "dataset");
  return dataset === undefined ? { files: entries, format } : { files: entries, format, dataset };
}

function formField(raw: JsonValue): FormField {
  if (!isJsonObject(raw)) throw malformed("FORM_FILL", "field");
  const { key, type, required } = raw;
  if (typeof key !== "string") throw malformed("FORM_FILL", "field key");
  if (!oneOf(FORM_FIELD_TYPES, type)) throw malformed("FORM_FILL", "field type");
  if (typeof required !== "boolean") throw malformed("FORM_FILL", "field required");
  const hasDefault = "default" in raw;
  const fallback = raw.default;
  return hasDefault && fallback !== undefined
    ? { key, type, required, hasDefault, default: fallback }
    : { key, type, required, hasDefault };
}

export function formFillView(payload: TaskPayload): FormFillView {
  const value = valueOf(payload, "FORM_FILL");
  const { template, data } = value;
  if (!isJsonObject(template) || !Array.isArray(template.fields)) throw malformed("FORM_FILL", "template");
  if (template.output === undefined) throw malformed("FORM_FILL", "template output");
  if (!isJsonObject(data)) throw malformed("FORM_FILL", "data");
  return { template: { fields: template.fields.map(formField), output: template.output }, data };
}

export function emailView(payload: TaskPayload): EmailView {
  const value = valueOf(payload, "EMAIL");
  const { subject, body, isHtml = false } = value;
  if (typeof subject !== "string") throw malformed("EMAIL", "subject");
  if (typeof body !== "string") throw malformed("EMAIL", "body");
  if (typeof isHtml !== "boolean") throw malformed("EMAIL", "isHtml");
  return {
    to: stringList("EMAIL", "to", value.to),
    cc: stringList("EMAIL", "cc", value.cc, []),
    bcc: stringList("EMAIL", "bcc", value.bcc, []),
    subject,
    body,
    isHtml,
  };
}
