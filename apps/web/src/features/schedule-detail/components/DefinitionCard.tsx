import type { ScheduleDetail } from "@sta/contracts";
import { useId, type ReactNode } from "react";
import { useCronPreview } from "@/shared/hooks/use-cron-preview";
import { browserZone, formatInstant, groupDigits } from "@/shared/lib/time";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { PayloadView } from "./PayloadView";

/** A term and its value; the value is named by its term, so it can be found by role and name. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[10rem_minmax(0,1fr)] gap-2 text-sm xl:grid-cols-[8rem_minmax(0,1fr)]">
      <dt id={id} className="text-muted-foreground">
        {label}
      </dt>
      <dd className="min-w-0 break-words text-foreground" aria-labelledby={id}>
        {children}
      </dd>
    </div>
  );
}

const none = <span className="text-muted-foreground">—</span>;

/** The definition (FR-020): timing with the rule's description, input, origin, overrides. */
export function DefinitionCard({ schedule }: { schedule: ScheduleDetail }) {
  const { timing } = schedule;
  // The description comes from the system's preview, the same source as the form (Clarifications Q1).
  const preview = useCronPreview({
    cronExpr: timing.kind === "cron" ? timing.cronExpr : "",
    timezone: timing.kind === "cron" ? timing.timezone : "",
    enabled: timing.kind === "cron",
    count: 1,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Definition</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <dl className="flex flex-col gap-2">
          <Row label="Timing">
            {timing.kind === "once" ? (
              <span>Once, at {formatInstant(timing.scheduleAt)}</span>
            ) : (
              <span className="flex flex-col gap-1">
                <span className="flex flex-wrap items-baseline gap-2">
                  <code className="font-mono break-all">{timing.cronExpr}</code>
                  <span className="text-muted-foreground">in {timing.timezone}</span>
                </span>
                <span className="text-foreground">
                  {preview.kind === "ready"
                    ? preview.preview.description
                    : preview.kind === "loading"
                      ? "…"
                      : null}
                </span>
              </span>
            )}
          </Row>
          <Row label="Source">{schedule.source ?? none}</Row>
          <Row label="Idempotency key">
            {schedule.idempotencyKey !== null ? (
              <span className="font-mono break-all">{schedule.idempotencyKey}</span>
            ) : (
              none
            )}
          </Row>
          <Row label="Max attempts">{schedule.maxAttempts}</Row>
          <Row label="Timeout">{`${groupDigits(schedule.timeoutMs)} ms`}</Row>
          <Row label="Created">{formatInstant(schedule.createdAt)}</Row>
          <Row label="Next run">{schedule.nextRunAt !== null ? formatInstant(schedule.nextRunAt) : none}</Row>
          <Row label="Shown in">{browserZone()}</Row>
        </dl>
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-foreground">Input</h3>
          <PayloadView type={schedule.type} payload={schedule.payload} />
        </section>
      </CardContent>
    </Card>
  );
}
