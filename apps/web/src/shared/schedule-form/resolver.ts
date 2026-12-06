import { createScheduleRequestSchemas, DEFAULT_SCHEDULE_LIMITS } from "@sta/contracts";
import { set, type FieldErrors, type Resolver, type UseFormSetError } from "react-hook-form";
import type { ApiError } from "@/services/api-error";
import { localInputToIso } from "@/shared/lib/time";
import { rowKeyProblem, type FormMode, type ScheduleFormValues } from "./form-values";
import { issuePathToField, type FormFieldName } from "./issue-paths";
import { toCreateRequest, toPushRequest } from "./to-request";

// The form resolver (research R6): the UI-only checks of data-model §3.4 first, then the very
// contracts schemas the api uses, on the mapped request. Every issue lands on its form field
// through `issuePathToField`; the first message per field wins.

export interface ValidationContext {
  readonly mode: FormMode;
  /** Read at validation time, so "in the future" means now. */
  readonly now: () => Date;
  /** An upload has not answered yet (research R8). */
  readonly uploadsInFlight: boolean;
  /** The preview's reason when the system refused the rule; `null` otherwise (FR-034a). */
  readonly cronRefusal: string | null;
}

const DEFAULT_CONTEXT: ValidationContext = {
  mode: "create",
  now: () => new Date(),
  uploadsInFlight: false,
  cronRefusal: null,
};

const schemas = createScheduleRequestSchemas(DEFAULT_SCHEDULE_LIMITS);

/** A one-off time that parses and is at or before `now`. */
export function onceTimeIsPast(values: Pick<ScheduleFormValues, "timing">, now: Date): boolean {
  if (values.timing.kind !== "once") return false;
  const iso = localInputToIso(values.timing.localDateTime);
  return iso !== null && new Date(iso).getTime() <= now.getTime();
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function uiOnlyErrors(values: ScheduleFormValues, context: ValidationContext): Map<FormFieldName, string> {
  const errors = new Map<FormFieldName, string>();
  const { timing, payload } = values;
  if (timing.kind === "once") {
    if (localInputToIso(timing.localDateTime) === null) {
      errors.set("timing.localDateTime", "Enter a date and time");
    } else if (context.mode === "create" && onceTimeIsPast(values, context.now())) {
      errors.set("timing.localDateTime", "Choose a time in the future");
    }
  } else if (context.cronRefusal !== null) {
    errors.set("timing.cronExpr", context.cronRefusal);
  }
  if (values.type === "FORM_FILL") {
    if (!isJson(payload.outputJson)) errors.set("payload.outputJson", "The output shape is not valid JSON");
    payload.fields.forEach((_row, index) => {
      const problem = rowKeyProblem(payload.fields, index);
      if (problem !== null) errors.set(`payload.fields.${index}.key`, problem);
    });
  }
  if (values.type === "FILE_IMPORT" && context.uploadsInFlight) {
    errors.set("payload.files", "Wait for the upload to finish");
  }
  return errors;
}

interface IssueLike {
  readonly code: string;
  readonly message: string;
  readonly minimum?: unknown;
  readonly expected?: unknown;
}

/** Contract messages read as phrases ("must be …"); a few zod defaults get plain words. */
function messageOf(issue: IssueLike): string {
  if (issue.message === "is required") return "Required";
  if (issue.code === "too_small" && Number(issue.minimum) === 1) return "Required";
  if (issue.code === "invalid_type" && (issue.expected === "int" || issue.expected === "number")) {
    return "Enter a whole number";
  }
  return issue.message.charAt(0).toUpperCase() + issue.message.slice(1);
}

/**
 * Where React Hook Form keeps an error for `field`: a field array's own error lives under
 * `.root`, beside its rows' errors.
 */
export function errorSlot(field: FormFieldName): string {
  return field === "payload.fields" ? "payload.fields.root" : field;
}

/** Every blocking problem, as `field → message`. Empty when the form may be sent. */
export function validateScheduleForm(
  values: ScheduleFormValues,
  context: ValidationContext = DEFAULT_CONTEXT,
): Partial<Record<FormFieldName, string>> {
  const errors = uiOnlyErrors(values, context);
  const result =
    context.mode === "push"
      ? schemas.pushByType[values.type].safeParse(toPushRequest(values))
      : schemas.createByType[values.type].safeParse(toCreateRequest(values));
  if (!result.success) {
    for (const issue of result.error.issues) {
      const field = issuePathToField(issue.path, values);
      if (!errors.has(field)) errors.set(field, messageOf(issue));
    }
  }
  return Object.fromEntries(errors);
}

/** React Hook Form resolver; pass a `ValidationContext` as `useForm({ context })`. */
export const scheduleResolver: Resolver<ScheduleFormValues, ValidationContext> = (values, context) => {
  const flat = validateScheduleForm(values, context ?? DEFAULT_CONTEXT);
  const entries = Object.entries(flat);
  if (entries.length === 0) return { values, errors: {} };
  const errors: FieldErrors<ScheduleFormValues> = {};
  for (const [field, message] of entries) {
    set(errors, errorSlot(field as FormFieldName), { type: "validation", message });
  }
  return { values: {}, errors };
};

/**
 * A server `400`'s details onto their fields (FR-037). Paths with no field are joined into the
 * form alert (`root`). Returns whether any detail was placed; the input is never touched.
 */
export function applyServerErrors(
  setError: UseFormSetError<ScheduleFormValues>,
  error: ApiError,
  values: ScheduleFormValues,
): boolean {
  const details = error.details ?? [];
  const unplaced: string[] = [];
  for (const detail of details) {
    const field = issuePathToField(detail.path, values);
    if (field === "root")
      unplaced.push(detail.path === "" ? detail.message : `${detail.path}: ${detail.message}`);
    else {
      const message = messageOf({ code: "server", message: detail.message });
      // A field array's own error goes under `.root`, which FieldPath does not name.
      setError(errorSlot(field) as FormFieldName, { type: "server", message });
    }
  }
  if (unplaced.length > 0) setError("root", { type: "server", message: unplaced.join("; ") });
  return details.length > 0;
}
