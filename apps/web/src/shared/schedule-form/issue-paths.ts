import type { FieldPath } from "react-hook-form";
import type { ScheduleFormValues } from "./form-values";

// One table from contracts/server issue paths to form fields (data-model §3.3). It serves the
// client resolver (zod paths) and server `400` details (`payload.to[3]` strings) alike.

export type FormFieldName = FieldPath<ScheduleFormValues> | "root";

type Segment = string | number;

/** `payload.to[3].x` → `["payload", "to", 3, "x"]`; `""` → `[]`. */
function segmentsOf(path: string | readonly PropertyKey[]): Segment[] {
  if (typeof path !== "string") {
    return path.map((key) => (typeof key === "number" ? key : String(key)));
  }
  if (path === "") return [];
  return path.split(/\.|(?=\[)/).map((part) => (/^\[\d+\]$/.test(part) ? Number(part.slice(1, -1)) : part));
}

const TOP_LEVEL: Record<string, FormFieldName> = {
  scheduleAt: "timing.localDateTime",
  cronExpr: "timing.cronExpr",
  timezone: "timing.timezone",
  maxAttempts: "advanced.maxAttempts",
  timeoutMs: "advanced.timeoutMs",
  idempotencyKey: "idempotencyKey",
  source: "source",
  type: "type",
};

/** Payload keys whose whole subtree is one form field (a list input, or a plain input). */
const PAYLOAD_FIELDS = new Set([
  "path",
  "encoding",
  "previewChars",
  "files",
  "format",
  "dataset",
  "to",
  "cc",
  "bcc",
  "subject",
  "body",
  "isHtml",
]);

const ROW_PARTS = new Set(["key", "type", "required", "default"]);

function formFillField(rest: Segment[], values: ScheduleFormValues): FormFieldName {
  const [section, second, third] = rest;
  if (section === "template") {
    if (second === "output") return "payload.outputJson";
    if (second === "fields") {
      if (typeof third !== "number") return "payload.fields";
      const part = rest[3];
      return (
        typeof part === "string" && ROW_PARTS.has(part)
          ? `payload.fields.${third}.${part}`
          : `payload.fields.${third}.key`
      ) as FormFieldName;
    }
    return "root";
  }
  if (section === "data" && typeof second === "string") {
    const row = values.payload.fields.find((candidate) => candidate.key.trim() === second);
    return row ? (`payload.data.${row.rowId}` as FormFieldName) : "root";
  }
  return "root";
}

/** The form field an issue at `path` belongs to; `root` (the form alert) when none matches. */
export function issuePathToField(
  path: string | readonly PropertyKey[],
  values: ScheduleFormValues,
): FormFieldName {
  const segments = segmentsOf(path);
  const [head, next, ...rest] = segments;
  if (head === undefined) return "timing.kind";
  if (head !== "payload") return (typeof head === "string" && TOP_LEVEL[head]) || "root";
  if (typeof next !== "string") return "root";
  if (PAYLOAD_FIELDS.has(next)) return `payload.${next}` as FormFieldName;
  return formFillField([next, ...rest], values);
}
