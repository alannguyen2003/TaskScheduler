import type { JsonObject, JsonValue } from "../shared/canonical-json.js";
import { PLACEHOLDER_PATTERN, placeholdersIn } from "../schedules/payloads/placeholders.js";
import type { FormField, FormFieldType, FormTemplate } from "../schedules/payloads/views.js";

// Form fill rules (specs/004-task-handlers/data-model.md §1.5, research R10): pure functions, no
// ports. `matchesFieldType` duplicates the contracts rule without zod; the api's payload catalogue
// test keeps the two in step.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Seconds required, any fraction, `Z` or `±HH:MM` (the grammar of `z.iso.datetime({ offset: true })`). */
const ISO_DATE_TIME =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** A calendar date `YYYY-MM-DD` that exists (Gregorian leap years). */
function isIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1) return false;
  const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= (days[month - 1] ?? 0);
}

function isIsoDateTime(value: string): boolean {
  const match = ISO_DATE_TIME.exec(value);
  return match !== null && isIsoDate(match[1] ?? "");
}

/** Whether `value` is a valid value for a field of `type` (task-payloads.md §Type matching). */
export function matchesFieldType(type: FormFieldType, value: unknown): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "date":
      return typeof value === "string" && (isIsoDate(value) || isIsoDateTime(value));
  }
}

export type FieldValue = { readonly present: true; readonly value: JsonValue } | { readonly present: false };

/** FR-027: the supplied value if the key is present, else the default if there is one, else absent. */
export function valueOf(field: FormField, data: JsonObject): FieldValue {
  if (Object.hasOwn(data, field.key)) return { present: true, value: data[field.key] as JsonValue };
  if (field.hasDefault) return { present: true, value: field.default ?? null };
  return { present: false };
}

export interface FormDataProblems {
  /** Required fields with no value and no default, then placeholders naming no field. */
  readonly missing: string[];
  /** Fields whose value (supplied or default) does not match the field type. */
  readonly invalid: string[];
}

/** What keeps `data` from filling `template` (FR-025): field keys only, in template order. */
export function checkFormData(template: FormTemplate, data: JsonObject): FormDataProblems {
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const field of template.fields) {
    const value = valueOf(field, data);
    if (!value.present) {
      if (field.required) missing.push(field.key);
    } else if (!matchesFieldType(field.type, value.value)) {
      invalid.push(field.key);
    }
  }
  const keys = new Set(template.fields.map((field) => field.key));
  for (const name of placeholdersIn(template.output)) if (!keys.has(name)) missing.push(name);
  return { missing, invalid };
}

const WHOLE_PLACEHOLDER = new RegExp(`^${PLACEHOLDER_PATTERN.source}$`);

function asText(value: JsonValue): string {
  return value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
}

/**
 * Fills the template's output with the data (FR-026): a string that is exactly one placeholder
 * becomes the value with its type kept (`null` when absent); embedded placeholders become the
 * value as text (`""` when absent); keys and non-string leaves are unchanged. Values are inserted
 * once, never filled again.
 */
export function fillTemplate(template: FormTemplate, data: JsonObject): JsonValue {
  const values = new Map<string, JsonValue>();
  for (const field of template.fields) {
    const value = valueOf(field, data);
    if (value.present) values.set(field.key, value.value);
  }
  const fill = (node: JsonValue): JsonValue => {
    if (typeof node === "string") {
      const whole = WHOLE_PLACEHOLDER.exec(node);
      if (whole) return values.get(whole[1] ?? "") ?? null;
      return node.replace(PLACEHOLDER_PATTERN, (_match, key: string) => {
        const value = values.get(key);
        return value === undefined ? "" : asText(value);
      });
    }
    if (Array.isArray(node)) return node.map(fill);
    if (node !== null && typeof node === "object") {
      return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, fill(value)]));
    }
    return node;
  };
  return fill(template.output);
}
