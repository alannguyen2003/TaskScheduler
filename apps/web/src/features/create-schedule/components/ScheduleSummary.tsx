import type { ReactNode } from "react";
import { useWatch } from "react-hook-form";
import { useCronPreview } from "@/shared/hooks/use-cron-preview";
import { formatInstant } from "@/shared/lib/time";
import { previewStateFor } from "@/shared/schedule-form/components/CronPreview";
import type { ScheduleFormValues } from "@/shared/schedule-form/form-values";
import type { AskedRule } from "@/shared/schedule-form/use-schedule-form";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { summarizeForm, type SummaryTiming } from "../lib/summary";

export interface ScheduleSummaryProps {
  /** The rule the Timing preview last asked about (shared key, so no request of its own). */
  readonly askedRule: AskedRule | null;
  readonly busy: boolean;
  /** The form's root refusal, conflict and failure alerts, shown above the summary. */
  readonly alerts?: ReactNode;
}

/** Summary wording differs from the preview's (I-9). */
const STATUS_TEXT = {
  idle: "Enter a complete rule to see the next runs",
  loading: "Working out the next runs…",
  invalid: "Rule not valid",
  unavailable: "Next runs unavailable",
} as const;

function TimingSummary({ timing }: Readonly<{ timing: SummaryTiming }>) {
  if (timing.kind === "once") return <p>{timing.text}</p>;
  return (
    <div className="flex flex-col gap-1.5">
      <p>
        Repeats on{" "}
        <code className="rounded-sm bg-surface-muted px-1 font-mono text-xs break-all">
          {timing.rule || "—"}
        </code>{" "}
        <span className="text-muted-foreground">({timing.timezone})</span>
      </p>
      {timing.status === "ready" ? (
        <>
          {timing.description !== undefined && <p className="font-medium">{timing.description}</p>}
          {timing.next !== undefined && timing.next.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-xs text-muted-foreground">Next runs, your time</p>
              <ol className="flex flex-col gap-0.5 text-xs tabular-nums">
                {timing.next.map((iso) => (
                  <li key={iso}>{formatInstant(iso)}</li>
                ))}
              </ol>
            </div>
          )}
        </>
      ) : (
        <p className={timing.status === "invalid" ? "text-danger-fg" : "text-muted-foreground"}>
          {STATUS_TEXT[timing.status]}
        </p>
      )}
    </div>
  );
}

/**
 * What will be created, restated in plain words, with the form's alerts and its one submit
 * button (006 research R9, FR-042, FR-044). It reads the form and the cached preview only.
 */
export function ScheduleSummary({ askedRule, busy, alerts }: ScheduleSummaryProps) {
  // useWatch() without a name is typed as a deep partial; the form always has every value,
  // because it starts from complete default values.
  const values = useWatch<ScheduleFormValues>() as ScheduleFormValues;
  const isCron = values.timing.kind === "cron";
  const answer = useCronPreview({
    cronExpr: askedRule?.cronExpr ?? "",
    timezone: askedRule?.timezone ?? "",
    enabled: isCron && askedRule !== null,
  });
  const current = { cronExpr: values.timing.cronExpr.trim(), timezone: values.timing.timezone };
  const state =
    askedRule === null ? ({ kind: "idle" } as const) : previewStateFor(current, askedRule, answer);
  const summary = summarizeForm(values, state);
  const TypeIcon = summary.type.icon;

  return (
    <section aria-label="Summary" className="flex flex-col gap-4">
      {alerts}
      <Card className="flex flex-col gap-4 p-4 text-sm sm:p-6">
        <h2 className="text-base leading-7 font-semibold">Summary</h2>
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">Task</p>
          <div className="flex items-start gap-2">
            <TypeIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="flex flex-col gap-0.5">
              <p className="font-medium">{summary.type.name}</p>
              {summary.type.description !== "" && (
                <p className="text-xs text-muted-foreground">{summary.type.description}</p>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">When</p>
          <TimingSummary timing={summary.timing} />
        </div>
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">Retries</p>
          <p>{summary.advanced}</p>
        </div>
        {/*
          Below xl the summary follows the form, so a `sticky` bar would only stick once the
          summary is in view; the bar is pinned to the viewport instead (FR-044). The page adds
          bottom padding so it never hides content. At xl the whole panel is sticky.
        */}
        <div className="max-xl:fixed max-xl:inset-x-0 max-xl:bottom-0 max-xl:z-20 max-xl:border-t max-xl:border-border max-xl:bg-surface/95 max-xl:p-4 max-xl:backdrop-blur md:max-xl:left-60">
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Creating…" : "Create schedule"}
          </Button>
        </div>
      </Card>
    </section>
  );
}
