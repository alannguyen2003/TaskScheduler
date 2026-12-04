import type { ErrorDetail } from "../../errors/domain-error.js";
import { isJsonObject, type JsonObject, type JsonValue } from "../../shared/canonical-json.js";
import { InvalidPayloadError, UnsupportedTaskTypeError } from "../errors.js";
import { isTaskType, type TaskType } from "../task-type.js";
import { pathProblem } from "./path-grammar.js";
import { placeholdersIn } from "./placeholders.js";

export interface PayloadLimits {
  /** Upper bound of `FILE_IMPORT.files` (`MAX_IMPORT_FILES`). */
  readonly maxImportFiles: number;
}

/**
 * A payload that satisfies its task type's domain invariants (contracts/task-payloads.md
 * §Domain invariants). The value is stored as given, with the contracts defaults applied;
 * the complete user-facing rules are enforced earlier by `packages/contracts` (research R2).
 */
export interface TaskPayload {
  readonly type: TaskType;
  readonly value: JsonObject;
}

export const MAX_EMAIL_RECIPIENTS = 50;
const FIELD_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const FIELD_TYPES = ["string", "number", "boolean", "date"];

type Collector = (path: string, message: string) => void;

function checkPath(value: JsonValue | undefined, path: string, report: Collector): void {
  if (typeof value !== "string") return report(path, "must be a string");
  const problem = pathProblem(value);
  if (problem !== null) report(path, problem);
}

function checkFileRead(payload: JsonObject, report: Collector): void {
  checkPath(payload.path, "payload.path", report);
}

function checkFileImport(payload: JsonObject, limits: PayloadLimits, report: Collector): void {
  const files = payload.files;
  if (!Array.isArray(files)) return report("payload.files", "must be a list");
  if (files.length < 1 || files.length > limits.maxImportFiles) {
    report("payload.files", `must have 1 to ${limits.maxImportFiles} entries`);
  }
  const seen = new Set<string>();
  files.forEach((entry, i) => {
    const at = `payload.files[${i}]`;
    if (!isJsonObject(entry)) return report(at, "must be an object");
    const hasRef = entry.fileRef !== undefined;
    const hasPath = entry.path !== undefined;
    if (hasRef === hasPath) return report(at, "must have exactly one of fileRef or path");
    const reference = hasPath ? entry.path : entry.fileRef;
    if (typeof reference !== "string")
      return report(`${at}.${hasPath ? "path" : "fileRef"}`, "must be a string");
    if (hasPath) checkPath(reference, `${at}.path`, report);
    const identity = `${hasPath ? "path" : "ref"}:${reference}`;
    if (seen.has(identity)) report(at, "duplicate entry");
    seen.add(identity);
  });
}

function checkFormFill(payload: JsonObject, report: Collector): void {
  const template = payload.template;
  if (!isJsonObject(template)) return report("payload.template", "must be an object");
  const fields = template.fields;
  if (!Array.isArray(fields) || fields.length === 0) {
    report("payload.template.fields", "must be a non-empty list");
  }
  const keys = new Set<string>();
  (Array.isArray(fields) ? fields : []).forEach((field, i) => {
    const at = `payload.template.fields[${i}]`;
    if (!isJsonObject(field)) return report(at, "must be an object");
    if (typeof field.key !== "string" || !FIELD_KEY.test(field.key)) {
      report(`${at}.key`, "must match ^[A-Za-z_][A-Za-z0-9_]{0,63}$");
    } else if (keys.has(field.key)) {
      report(`${at}.key`, "duplicate key");
    } else {
      keys.add(field.key);
    }
    if (typeof field.type !== "string" || !FIELD_TYPES.includes(field.type)) {
      report(`${at}.type`, "must be one of: string, number, boolean, date");
    }
  });
  if (template.output === undefined) return report("payload.template.output", "is required");
  for (const name of placeholdersIn(template.output)) {
    if (!keys.has(name)) report("payload.template.output", `placeholder {{${name}}} names no field`);
  }
}

function checkRecipients(value: JsonValue | undefined, path: string, min: number, report: Collector): void {
  if (value === undefined && min === 0) return;
  if (!Array.isArray(value)) return report(path, "must be a list");
  if (value.length < min || value.length > MAX_EMAIL_RECIPIENTS) {
    report(path, `must have ${min} to ${MAX_EMAIL_RECIPIENTS} addresses`);
  }
}

function checkEmail(payload: JsonObject, report: Collector): void {
  checkRecipients(payload.to, "payload.to", 1, report);
  checkRecipients(payload.cc, "payload.cc", 0, report);
  checkRecipients(payload.bcc, "payload.bcc", 0, report);
}

export const TaskPayload = {
  /**
   * Checks the invariants of `type` and returns the payload. Every violation becomes one detail
   * entry of a single `InvalidPayloadError`.
   */
  of(type: string, value: unknown, limits: PayloadLimits): TaskPayload {
    if (!isTaskType(type)) throw new UnsupportedTaskTypeError(type);
    if (!isJsonObject(value))
      throw new InvalidPayloadError([{ path: "payload", message: "must be an object" }]);

    const details: ErrorDetail[] = [];
    const report: Collector = (path, message) => void details.push({ path, message });
    switch (type) {
      case "FILE_READ":
        checkFileRead(value, report);
        break;
      case "FILE_IMPORT":
        checkFileImport(value, limits, report);
        break;
      case "FORM_FILL":
        checkFormFill(value, report);
        break;
      case "EMAIL":
        checkEmail(value, report);
        break;
      default: {
        const unreachable: never = type;
        throw new UnsupportedTaskTypeError(unreachable);
      }
    }
    if (details.length > 0) throw new InvalidPayloadError(details);
    return Object.freeze({ type, value });
  },
};
