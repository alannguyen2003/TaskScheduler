import { useEffect, useMemo } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { useCronPreview, type CronPreviewState } from "@/shared/hooks/use-cron-preview";
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value";
import { browserZone, formatInstant } from "@/shared/lib/time";
import type { ScheduleFormValues } from "../form-values";
import { useScheduleFormSignals, type AskedRule } from "../use-schedule-form";
import { Alert } from "@/shared/ui/alert";

type Rule = AskedRule;

const sameRule = (a: Rule, b: Rule) => a.cronExpr === b.cronExpr && a.timezone === b.timezone;
const hasFiveFields = (expr: string) => expr.split(/\s+/).filter(Boolean).length === 5;
const DEBOUNCE_MS = 400;

/**
 * What to show for the typed rule (`current`) given the rule last asked about and its answer:
 * the answer only while both rules match; otherwise "loading" for a complete rule, "idle" if not.
 * Shared with the create summary, so both say the same thing at the same time (006 R9).
 */
export function previewStateFor(current: Rule, asked: Rule, answer: CronPreviewState): CronPreviewState {
  if (sameRule(current, asked)) return answer;
  return hasFiveFields(current.cronExpr) ? { kind: "loading" } : { kind: "idle" };
}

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
  const state = previewStateFor(current, asked, answer);

  const refusal = state.kind === "invalid" ? state.reason : null;
  const { setCronRefusal } = signals;
  useEffect(() => {
    setCronRefusal(refusal);
  }, [refusal, setCronRefusal]);
  useEffect(() => () => setCronRefusal(null), [setCronRefusal]);

  const { setAskedRule } = signals;
  const { cronExpr: askedExpr, timezone: askedZone } = asked;
  useEffect(() => {
    setAskedRule({ cronExpr: askedExpr, timezone: askedZone });
  }, [askedExpr, askedZone, setAskedRule]);
  useEffect(() => () => setAskedRule(null), [setAskedRule]);

  return (
    <section
      aria-label="Preview"
      aria-live="polite"
      className="rounded-md border border-border bg-surface-muted p-3 text-sm"
    >
      <PreviewBody state={state} />
    </section>
  );
}

function PreviewBody({ state }: { state: CronPreviewState }) {
  switch (state.kind) {
    case "idle":
      return <p className="text-muted-foreground">Enter all 5 fields to see the next runs.</p>;
    case "loading":
      return <p className="text-muted-foreground">Calculating…</p>;
    case "invalid":
      // No role: the "Preview" region is already the polite live region (I-9, I-18).
      return (
        <Alert tone="error">
          <p className="font-medium">Invalid: {state.reason}. Fix the rule to create the schedule.</p>
        </Alert>
      );
    case "unavailable":
      return (
        <Alert tone="warning">
          <p>
            Preview unavailable: the system could not be reached. You can still submit; the rule is checked
            then.
          </p>
        </Alert>
      );
    case "ready": {
      const { preview } = state;
      return (
        <div className="grid gap-2">
          <p className="font-medium text-foreground">{preview.description}</p>
          <p className="text-xs text-muted-foreground">
            Next {preview.occurrences.length} runs. Your time ({browserZone()}) · schedule zone (
            {preview.timezone})
          </p>
          <ol className="grid gap-0.5">
            {preview.occurrences.map((iso) => (
              <li key={iso} className="tabular-nums">
                {formatInstant(iso)}
                <span className="text-muted-foreground"> · {formatInstant(iso, preview.timezone)}</span>
              </li>
            ))}
          </ol>
        </div>
      );
    }
  }
}
