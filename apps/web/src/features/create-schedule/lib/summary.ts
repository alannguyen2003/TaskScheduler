import type { LucideIcon } from "lucide-react";
import type { CronPreviewState } from "@/shared/hooks/use-cron-preview";
import { taskTypePresentation } from "@/shared/lib/presentation";
import { formatInstant, groupDigits, localInputToIso } from "@/shared/lib/time";
import type { ScheduleFormValues } from "@/shared/schedule-form/form-values";

// The create summary (006 data-model §3.3): a plain-words restatement of what the form holds.
// Pure: it only reads the values and the preview the form already has (FR-042).

export type SummaryTiming =
  | { readonly kind: "once"; readonly text: string }
  | {
      readonly kind: "cron";
      readonly rule: string;
      readonly timezone: string;
      readonly status: CronPreviewState["kind"];
      readonly description?: string;
      /** The first three occurrences (ISO), when the preview is ready. */
      readonly next?: readonly string[];
    };

export interface FormSummary {
  readonly type: { readonly name: string; readonly description: string; readonly icon: LucideIcon };
  readonly timing: SummaryTiming;
  readonly advanced: string;
}

const NEXT_RUNS_SHOWN = 3;

/** Milliseconds as seconds: 20000 → "20 s", 1500 → "1.5 s". */
function seconds(ms: number): string {
  const value = ms / 1000;
  return Number.isInteger(value) ? `${groupDigits(value)} s` : `${value.toFixed(1)} s`;
}

function timingOf(values: ScheduleFormValues, preview: CronPreviewState): SummaryTiming {
  const { timing } = values;
  if (timing.kind === "once") {
    const iso = localInputToIso(timing.localDateTime);
    return { kind: "once", text: iso === null ? "Choose a date and time" : `Once, on ${formatInstant(iso)}` };
  }
  const base = { kind: "cron" as const, rule: timing.cronExpr.trim(), timezone: timing.timezone };
  if (preview.kind !== "ready") return { ...base, status: preview.kind };
  return {
    ...base,
    status: "ready",
    description: preview.preview.description,
    next: preview.preview.occurrences.slice(0, NEXT_RUNS_SHOWN),
  };
}

function advancedOf(values: ScheduleFormValues): string {
  const attempts = values.advanced.maxAttempts.trim();
  const timeout = values.advanced.timeoutMs.trim();
  if (attempts === "" && timeout === "") return "System defaults";
  const timeoutMs = Number(timeout);
  const attemptsText = attempts === "" ? "Default attempts" : `Up to ${attempts} attempts`;
  const timeoutText =
    timeout === ""
      ? "default timeout"
      : Number.isFinite(timeoutMs)
        ? `${seconds(timeoutMs)} timeout`
        : `${timeout} timeout`;
  return `${attemptsText} · ${timeoutText}`;
}

/** What will be created, in plain words, from the form values and the cached preview. */
export function summarizeForm(values: ScheduleFormValues, preview: CronPreviewState): FormSummary {
  const { name, description, icon } = taskTypePresentation(values.type);
  return {
    type: { name, description, icon },
    timing: timingOf(values, preview),
    advanced: advancedOf(values),
  };
}
