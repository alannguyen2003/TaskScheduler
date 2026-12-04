import { z } from "zod";

// Per-type payload rules (specs/002-schedule-api/contracts/task-payloads.md). This is the complete
// user-facing rule set: it reports every violation with its path (FR-009). `packages/domain`
// re-checks the safety-relevant subset; apps/api's shared catalogue keeps the two in step.

const MAX_ECHO = 64;
const clip = (value: string) => (value.length > MAX_ECHO ? `${value.slice(0, MAX_ECHO)}…` : value);

/** Refinements that must run even when sibling fields failed, so every violation is reported. */
const always = { when: (payload: { value: unknown }) => isRecord(payload.value) } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `z.strictObject` whose unknown-key message never repeats more than 64 characters of a key. */
export function strict<T extends z.ZodRawShape>(shape: T) {
  return z.strictObject(shape, {
    error: (issue) =>
      issue.code === "unrecognized_keys"
        ? `Unrecognized key${issue.keys.length > 1 ? "s" : ""}: ${issue.keys.map((key) => `"${clip(key)}"`).join(", ")}`
        : undefined,
  });
}

// ---- path grammar (task-payloads.md §Path grammar; same rules as the domain) -------------------

export const MAX_PATH_LENGTH = 1024;

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** Why `path` is not an acceptable relative path, or `null`. Never echoes the path. */
export function pathProblem(path: string): string | null {
  if (path.length === 0) return "must not be empty";
  if (path.length > MAX_PATH_LENGTH) return `must be at most ${MAX_PATH_LENGTH} characters`;
  if (hasControlCharacter(path)) return "must not contain control characters";
  if (path.startsWith("/") || path.startsWith("\\")) return "must be a relative path";
  if (/^[A-Za-z]:/.test(path)) return "must not start with a drive prefix";
  const segments = path.split(/[/\\]/);
  if (segments.includes("..")) return "must not contain '..' segments";
  if (segments.some((segment) => segment === "" || segment === ".")) {
    return "must not contain empty or '.' segments";
  }
  return null;
}

export const RelativePathSchema = z.string().superRefine((path, ctx) => {
  const problem = pathProblem(path);
  if (problem !== null) ctx.addIssue({ code: "custom", message: problem });
});

// ---- FILE_READ ----------------------------------------------------------------------------------

export const FileReadPayloadSchema = strict({
  path: RelativePathSchema,
  encoding: z.enum(["utf8", "utf16le", "latin1", "ascii"]).default("utf8"),
  previewChars: z.int().min(1).max(2000).default(500),
});

// ---- FILE_IMPORT --------------------------------------------------------------------------------

export const FILE_REF_PATTERN = /^upl_[0-9a-f]{32}$/;

const FileImportEntrySchema = strict({
  fileRef: z
    .string()
    .regex(FILE_REF_PATTERN, { error: "must be upl_ followed by 32 lowercase hex characters" })
    .optional(),
  path: RelativePathSchema.optional(),
}).superRefine((entry, ctx) => {
  if ((entry.fileRef === undefined) === (entry.path === undefined)) {
    ctx.addIssue({ code: "custom", message: "must have exactly one of fileRef or path" });
  }
}, always);

function noControl(value: string): boolean {
  return !hasControlCharacter(value);
}

export function createFileImportPayloadSchema(maxImportFiles: number) {
  return strict({
    files: z
      .array(FileImportEntrySchema)
      .min(1)
      .max(maxImportFiles, { error: `must have at most ${maxImportFiles} entries` })
      .superRefine(
        (files, ctx) => {
          const seen = new Set<string>();
          files.forEach((entry, i) => {
            if (!isRecord(entry)) return;
            const identity =
              typeof entry.path === "string"
                ? `path:${entry.path}`
                : typeof entry.fileRef === "string"
                  ? `ref:${entry.fileRef}`
                  : null;
            if (identity === null) return;
            if (seen.has(identity)) ctx.addIssue({ code: "custom", path: [i], message: "duplicate entry" });
            seen.add(identity);
          });
        },
        { when: (payload) => Array.isArray(payload.value) },
      ),
    format: z.enum(["csv", "json", "auto"]).default("auto"),
    dataset: z
      .string()
      .min(1)
      .max(100)
      .refine(noControl, { error: "must not contain control characters" })
      .optional(),
  });
}

// ---- FORM_FILL ----------------------------------------------------------------------------------

export const FIELD_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const PLACEHOLDER = /\{\{([A-Za-z_][A-Za-z0-9_]{0,63})\}\}/g;
const MAX_OUTPUT_DEPTH = 20;

export const FormFieldType = z.enum(["string", "number", "boolean", "date"]);
export type FormFieldType = z.infer<typeof FormFieldType>;

const isoDate = z.iso.date();
const isoDateTime = z.iso.datetime({ offset: true });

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
      return (
        typeof value === "string" &&
        (isoDate.safeParse(value).success || isoDateTime.safeParse(value).success)
      );
  }
}

const FormFieldSchema = strict({
  key: z.string().regex(FIELD_KEY_PATTERN, { error: "must match ^[A-Za-z_][A-Za-z0-9_]{0,63}$" }),
  type: FormFieldType,
  required: z.boolean(),
  default: z.json().optional(),
});

function depthOf(value: unknown): number {
  if (Array.isArray(value)) return 1 + Math.max(0, ...value.map(depthOf));
  if (isRecord(value)) return 1 + Math.max(0, ...Object.values(value).map(depthOf));
  return 0;
}

function placeholdersIn(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    for (const match of value.matchAll(PLACEHOLDER)) if (match[1] !== undefined) found.add(match[1]);
  } else if (Array.isArray(value)) {
    value.forEach((item) => placeholdersIn(item, found));
  } else if (isRecord(value)) {
    Object.values(value).forEach((item) => placeholdersIn(item, found));
  }
  return found;
}

interface FieldView {
  readonly key: string;
  readonly type: FormFieldType | undefined;
  readonly required: boolean;
  readonly hasDefault: boolean;
  readonly default: unknown;
}

/** The well-formed parts of `template.fields`, read defensively (siblings may have failed). */
function fieldsOf(template: unknown): { index: number; field: FieldView }[] {
  if (!isRecord(template) || !Array.isArray(template.fields)) return [];
  return template.fields.flatMap((raw: unknown, index) => {
    if (!isRecord(raw) || typeof raw.key !== "string") return [];
    const parsedType = FormFieldType.safeParse(raw.type);
    return [
      {
        index,
        field: {
          key: raw.key,
          type: parsedType.success ? parsedType.data : undefined,
          required: raw.required === true,
          hasDefault: "default" in raw,
          default: raw.default,
        },
      },
    ];
  });
}

export const FormFillPayloadSchema = strict({
  template: strict({
    fields: z.array(FormFieldSchema).min(1).max(100),
    output: z.json(),
  }),
  data: z.record(z.string(), z.json()),
}).superRefine((payload, ctx) => {
  const template: unknown = payload.template;
  const fields = fieldsOf(template);
  const keys = new Map<string, FieldView>();

  for (const { index, field } of fields) {
    if (keys.has(field.key)) {
      ctx.addIssue({ code: "custom", path: ["template", "fields", index, "key"], message: "duplicate key" });
      continue;
    }
    keys.set(field.key, field);
    if (field.hasDefault && field.type !== undefined && !matchesFieldType(field.type, field.default)) {
      ctx.addIssue({
        code: "custom",
        path: ["template", "fields", index, "default"],
        message: `must be a ${field.type}`,
      });
    }
  }

  if (isRecord(template) && "output" in template) {
    if (depthOf(template.output) > MAX_OUTPUT_DEPTH) {
      ctx.addIssue({
        code: "custom",
        path: ["template", "output"],
        message: `must be nested at most ${MAX_OUTPUT_DEPTH} levels`,
      });
    }
    for (const name of placeholdersIn(template.output)) {
      if (!keys.has(name)) {
        ctx.addIssue({
          code: "custom",
          path: ["template", "output"],
          message: `placeholder {{${name}}} names no field`,
        });
      }
    }
  }

  const data: unknown = payload.data;
  if (!isRecord(data) || fields.length === 0) return;
  for (const [key, value] of Object.entries(data)) {
    const field = keys.get(key);
    if (!field) {
      ctx.addIssue({ code: "custom", path: ["data", key], message: "is not a field of the template" });
    } else if (field.type !== undefined && !matchesFieldType(field.type, value)) {
      ctx.addIssue({ code: "custom", path: ["data", key], message: `must be a ${field.type}` });
    }
  }
  for (const field of keys.values()) {
    if (field.required && !field.hasDefault && !(field.key in data)) {
      ctx.addIssue({ code: "custom", path: ["data", field.key], message: "is required" });
    }
  }
}, always);

// ---- EMAIL --------------------------------------------------------------------------------------

export const MAX_EMAIL_BODY_BYTES = 102_400;

/** UTF-8 byte length without `TextEncoder`/`Buffer`, so contracts stays free of runtime globals. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

const Recipients = z.array(z.email());

export const EmailPayloadSchema = strict({
  to: Recipients.min(1).max(50),
  cc: Recipients.max(50).default([]),
  bcc: Recipients.max(50).default([]),
  subject: z
    .string()
    .min(1)
    .max(200)
    .refine((subject) => !/[\r\n]/.test(subject), { error: "must not contain line breaks" }),
  body: z.string().refine((body) => utf8Length(body) <= MAX_EMAIL_BODY_BYTES, {
    error: `must be at most ${MAX_EMAIL_BODY_BYTES} bytes in UTF-8`,
  }),
  isHtml: z.boolean().default(false),
});

// ---- by type -----------------------------------------------------------------------------------

export interface ScheduleLimits {
  /** Upper bound of `FILE_IMPORT.files` (`MAX_IMPORT_FILES`). */
  readonly maxImportFiles: number;
}

export const DEFAULT_SCHEDULE_LIMITS: ScheduleLimits = Object.freeze({ maxImportFiles: 20 });

export function createPayloadSchemas(limits: ScheduleLimits) {
  return {
    FILE_READ: FileReadPayloadSchema,
    FILE_IMPORT: createFileImportPayloadSchema(limits.maxImportFiles),
    FORM_FILL: FormFillPayloadSchema,
    EMAIL: EmailPayloadSchema,
  } as const;
}
