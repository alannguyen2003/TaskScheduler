import type { TaskType } from "@sta/contracts";
import { CircleDot, ClipboardPen, FileSearch, Import, Mail, type LucideIcon } from "lucide-react";
import { taskTypeLabel } from "./labels";

// Static presentation lookups (006 data-model §2): an icon and one line per task type, and the
// plain-words help shown next to technical fields.

export interface TaskTypePresentation {
  readonly name: string;
  readonly icon: LucideIcon;
  readonly description: string;
}

const TASK_TYPE: Record<TaskType, { icon: LucideIcon; description: string }> = {
  FILE_READ: {
    icon: FileSearch,
    description: "Reads a file from the shared folder and records its contents.",
  },
  FILE_IMPORT: {
    icon: Import,
    description: "Imports CSV or JSON files into a dataset, row by row.",
  },
  FORM_FILL: {
    icon: ClipboardPen,
    description: "Fills a form template with data and produces a document.",
  },
  EMAIL: {
    icon: Mail,
    description: "Sends an email to one or more recipients (captured by Mailpit in development).",
  },
};

const isTaskType = (type: string): type is TaskType => Object.hasOwn(TASK_TYPE, type);

/** Name, icon and description of a task type; an unknown value shows as itself (spec edge case). */
export function taskTypePresentation(type: string): TaskTypePresentation {
  if (!isTaskType(type)) return { name: type, icon: CircleDot, description: "" };
  return { name: taskTypeLabel(type), ...TASK_TYPE[type] };
}

export interface FieldHelp {
  /** Lower case: the help button is named "About <term>". */
  readonly term: string;
  readonly text: string;
  readonly example?: string;
}

export const FIELD_HELP = {
  idempotencyKey: {
    term: "idempotency key",
    text:
      "A name you choose for this request. Sending the same key again returns the schedule " +
      "already created instead of making a second one.",
    example: "order-42",
  },
  source: {
    term: "source",
    text: "Which system or person asked for this schedule. Used to find and filter schedules later.",
    example: "erp",
  },
  rule: {
    term: "rule",
    text: "When the schedule repeats, written as 5 fields: minute, hour, day of month, month, day of week.",
    example: "0 8 * * 1-5 (08:00 on weekdays)",
  },
  timezone: {
    term: "timezone",
    text:
      'The place whose clock the rule follows, so "08:00" means 08:00 there, including ' +
      "daylight-saving changes.",
  },
  maxAttempts: {
    term: "max attempts",
    text: "How many times one run is tried before it is marked failed. Empty uses the system default.",
    example: "3",
  },
  timeoutMs: {
    term: "timeout",
    text:
      "How long one attempt may take before it is stopped and counted as failed. Empty uses the " +
      "system default.",
    example: "20000 (20 s)",
  },
} as const satisfies Record<string, FieldHelp>;
