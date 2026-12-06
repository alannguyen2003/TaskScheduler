import type { FormFieldType, TaskType } from "@sta/contracts";
import { toLocalInputValue } from "@/shared/lib/time";

// The form-values model (data-model §3, research R6): shaped for inputs, mapped to a contracts
// request by `toRequest`. One payload object holds every type's fields, so the form keeps a
// single shape; `switchType` replaces it with the chosen type's defaults.

export type FormMode = "create" | "push";
export type TaskTypeName = TaskType;
export type DataValue = string | number | boolean | null;

/** One form-fill template row. `rowId` keys its data input, so a rename keeps the value. */
export interface FormFillRow {
  readonly rowId: string;
  readonly key: string;
  readonly type: FormFieldType;
  readonly required: boolean;
  /** Text of the default value; empty means none. */
  readonly default: string;
}

export type FileEntry =
  | {
      readonly kind: "upload";
      readonly fileRef: string;
      readonly originalName: string;
      readonly sizeBytes: number;
    }
  | { readonly kind: "path"; readonly path: string };

export interface PayloadValues {
  // FILE_READ
  readonly path: string;
  readonly encoding: "utf8" | "utf16le" | "latin1" | "ascii";
  readonly previewChars: string;
  // FILE_IMPORT
  readonly files: FileEntry[];
  readonly format: "auto" | "csv" | "json";
  readonly dataset: string;
  // FORM_FILL
  readonly fields: FormFillRow[];
  readonly data: Record<string, DataValue>;
  readonly outputJson: string;
  // EMAIL
  readonly to: string[];
  readonly cc: string[];
  readonly bcc: string[];
  readonly subject: string;
  readonly body: string;
  readonly isHtml: boolean;
}

export interface TimingValues {
  readonly kind: "once" | "cron";
  /** A `datetime-local` value in the browser zone. */
  readonly localDateTime: string;
  readonly cronExpr: string;
  readonly timezone: string;
}

/** Number inputs as text: empty means "use the system default" and is left out. */
export interface AdvancedValues {
  readonly maxAttempts: string;
  readonly timeoutMs: string;
}

export interface ScheduleFormValues {
  readonly type: TaskType;
  readonly payload: PayloadValues;
  readonly timing: TimingValues;
  readonly advanced: AdvancedValues;
  /** Push only. */
  readonly idempotencyKey: string;
  /** Push only. */
  readonly source: string;
}

export const TASK_TYPES: readonly TaskType[] = ["FILE_READ", "FILE_IMPORT", "FORM_FILL", "EMAIL"];
export const DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";
const DEFAULT_LEAD_MS = 10 * 60_000;

/** A fresh, unique row id (never a valid field key, so it cannot be confused with one). */
export function newRowId(): string {
  return `row-${crypto.randomUUID()}`;
}

const BLANK_PAYLOAD: PayloadValues = {
  path: "",
  encoding: "utf8",
  previewChars: "500",
  files: [],
  format: "auto",
  dataset: "",
  fields: [],
  data: {},
  outputJson: "",
  to: [],
  cc: [],
  bcc: [],
  subject: "",
  body: "",
  isHtml: false,
};

/** The form-fill example the form opens with (Clarifications Q4): it is valid as it stands. */
function formFillExample(): Pick<PayloadValues, "fields" | "data" | "outputJson"> {
  const customer = newRowId();
  const vip = newRowId();
  return {
    fields: [
      { rowId: customer, key: "customer", type: "string", required: true, default: "" },
      { rowId: vip, key: "vip", type: "boolean", required: false, default: "" },
    ],
    data: { [customer]: "Ada Lovelace", [vip]: false },
    outputJson: JSON.stringify({ greeting: "Hello {{customer}}", vip: "{{vip}}" }, null, 2),
  };
}

/** The payload defaults of `type`; the other types' fields are blank. */
export function defaultPayload(type: TaskType): PayloadValues {
  return type === "FORM_FILL" ? { ...BLANK_PAYLOAD, ...formFillExample() } : { ...BLANK_PAYLOAD };
}

/** A new form: `type` (default EMAIL), a one-off time 10 minutes from `now`. */
export function emptyFormValues(now: Date = new Date(), type: TaskType = "EMAIL"): ScheduleFormValues {
  return {
    type,
    payload: defaultPayload(type),
    timing: {
      kind: "once",
      localDateTime: toLocalInputValue(new Date(now.getTime() + DEFAULT_LEAD_MS)),
      cronExpr: "",
      timezone: DEFAULT_TIMEZONE,
    },
    advanced: { maxAttempts: "", timeoutMs: "" },
    idempotencyKey: "",
    source: "",
  };
}

/** Another type: its payload defaults; timing, advanced settings, key and source kept (FR-030). */
export function switchType(values: ScheduleFormValues, type: TaskType): ScheduleFormValues {
  return { ...values, type, payload: defaultPayload(type) };
}

/** A template default or text input as the typed value it stands for (mismatches stay text). */
export function fieldValueFromText(type: FormFieldType, text: string): DataValue {
  switch (type) {
    case "number": {
      const number = Number(text);
      return text.trim() !== "" && Number.isFinite(number) ? number : text;
    }
    case "boolean":
      return text === "true" ? true : text === "false" ? false : text;
    default:
      return text;
  }
}

/** Rows whose key is empty or repeated get no data input (data-model §3.2). */
export function rowKeyProblem(rows: readonly FormFillRow[], index: number): string | null {
  const key = rows[index]?.key.trim() ?? "";
  if (key === "") return "Enter a key";
  const first = rows.findIndex((row) => row.key.trim() === key);
  return first !== index ? "This key is already used" : null;
}
