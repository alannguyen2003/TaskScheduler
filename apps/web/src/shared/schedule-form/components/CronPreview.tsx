import { useEffect, useMemo } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { useCronPreview, type CronPreviewState } from "@/shared/hooks/use-cron-preview";
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value";
import { browserZone, formatInstant } from "@/shared/lib/time";
import type { ScheduleFormValues } from "../form-values";
import { useScheduleFormSignals } from "../use-schedule-form";

interface Rule {
  readonly cronExpr: string;
  readonly timezone: string;
}

const sameRule = (a: Rule, b: Rule) => a.cronExpr === b.cronExpr && a.timezone === b.timezone;
const hasFiveFields = (expr: string) => expr.split(/\s+/).filter(Boolean).length === 5;
const DEBOUNCE_MS = 400;

/**
 * The system's preview of the rule being typed (FR-034, FR-034a, research R10). It asks 400 ms
 * after the last keystroke; while the typed rule differs from the one asked about, it says
 * "Calculating…", so an answer for an older rule is never shown.
 */
export function CronPreview() {
  const { control } = useFormContext<ScheduleFormValues>();
  const signals = useScheduleFormSignals();
  const [cronExpr, timezone] = useWatch({ control, name: ["timing.cronExpr", "timing.timezone"] });
  const current = useMemo<Rule>(() => ({ cronExpr: cronExpr.trim(), timezone }), [cronExpr, timezone]);
  const asked = useDebouncedValue(current, DEBOUNCE_MS, sameRule);
  const answer = useCronPreview({ ...asked, enabled: true });
  const state: CronPreviewState = sameRule(current, asked)
    ? answer
    : hasFiveFields(current.cronExpr)
      ? { kind: "loading" }
      : { kind: "idle" };

  const refusal = state.kind === "invalid" ? state.reason : null;
  const { setCronRefusal } = signals;
  useEffect(() => {
    setCronRefusal(refusal);
  }, [refusal, setCronRefusal]);
  useEffect(() => () => setCronRefusal(null), [setCronRefusal]);

  return (
    <section
      aria-label="Preview"
      aria-live="polite"
      className="rounded-md border border-neutral-200 bg-neutral-50 p-3 text-sm"
    >
      <PreviewBody state={state} />
    </section>
  );
}

function PreviewBody({ state }: { state: CronPreviewState }) {
  switch (state.kind) {
    case "idle":
      return <p className="text-neutral-500">Enter all 5 fields to see the next runs.</p>;
    case "loading":
      return <p className="text-neutral-600">Calculating…</p>;
    case "invalid":
      return (
        <p className="font-medium text-red-700">
          Invalid: {state.reason}. Fix the rule to create the schedule.
        </p>
      );
    case "unavailable":
      return (
        <p className="text-amber-800">
          Preview unavailable: the system could not be reached. You can still submit; the rule is checked
          then.
        </p>
      );
    case "ready": {
      const { preview } = state;
      return (
        <div className="grid gap-2">
          <p className="font-medium text-neutral-900">{preview.description}</p>
          <p className="text-xs text-neutral-500">
            Next {preview.occurrences.length} runs. Your time ({browserZone()}) · schedule zone (
            {preview.timezone})
          </p>
          <ol className="grid gap-0.5">
            {preview.occurrences.map((iso) => (
              <li key={iso} className="tabular-nums">
                {formatInstant(iso)}
                <span className="text-neutral-500"> · {formatInstant(iso, preview.timezone)}</span>
              </li>
            ))}
          </ol>
        </div>
      );
    }
  }
}
