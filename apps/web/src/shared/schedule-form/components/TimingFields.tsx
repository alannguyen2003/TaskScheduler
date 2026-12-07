import { useId } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { useNow } from "@/shared/hooks/use-now";
import { FIELD_HELP } from "@/shared/lib/presentation";
import { browserZone, timezoneOptions, toLocalInputValue } from "@/shared/lib/time";
import { cn } from "@/shared/lib/utils";
import { Alert } from "@/shared/ui/alert";
import { Input } from "@/shared/ui/input";
import { Select } from "@/shared/ui/select";
import type { ScheduleFormValues } from "../form-values";
import { onceTimeIsPast } from "../resolver";
import { useScheduleFormSignals } from "../use-schedule-form";
import { CronPreview } from "./CronPreview";
import { Field, FieldMessage, useFieldError } from "./field";

const ZONES = timezoneOptions();
const KINDS = [
  ["once", "Once"],
  ["cron", "Recurring"],
] as const;

/** Once (a local date and time) or Recurring (a 5-field rule, a zone and the preview) — FR-033. */
export function TimingFields() {
  const { register, control } = useFormContext<ScheduleFormValues>();
  const { mode } = useScheduleFormSignals();
  const [kind, localDateTime] = useWatch({ control, name: ["timing.kind", "timing.localDateTime"] });
  const now = useNow();
  const id = useId();
  const kindError = useFieldError("timing.kind");
  const pastInPush =
    mode === "push" && onceTimeIsPast({ timing: { kind, localDateTime, cronExpr: "", timezone: "" } }, now);

  return (
    <div className="grid gap-4">
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium text-foreground">Timing</legend>
        {/* A segmented pair over the same native radios (labels "Once" / "Recurring" unchanged). */}
        <div className="inline-flex w-fit gap-1 rounded-md border border-border bg-surface-muted p-1 text-sm">
          {KINDS.map(([value, text]) => (
            <label
              key={value}
              htmlFor={`${id}-${value}`}
              className={cn(
                "flex cursor-pointer items-center rounded-sm px-3 py-1.5",
                "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                kind === value
                  ? "bg-surface font-semibold text-foreground shadow-card"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <input
                id={`${id}-${value}`}
                type="radio"
                value={value}
                className="sr-only"
                {...register("timing.kind")}
              />
              {text}
            </label>
          ))}
        </div>
        <FieldMessage message={kindError} />
      </fieldset>

      {kind === "once" ? (
        <div className="grid gap-2">
          <Field name="timing.localDateTime" label="Run at" hint={`In your time zone (${browserZone()})`}>
            {(props) => (
              <Input
                {...props}
                {...register("timing.localDateTime")}
                type="datetime-local"
                min={toLocalInputValue(now)}
                className="w-fit"
              />
            )}
          </Field>
          {pastInPush && (
            <Alert tone="warning" role="status">
              This time has passed. A resend of a key the system already knows still answers with its
              schedule; a new key is refused (SCHEDULE_IN_PAST).
            </Alert>
          )}
        </div>
      ) : (
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              name="timing.cronExpr"
              label="Rule"
              hint="minute hour day-of-month month day-of-week · e.g. 0 8 * * 1-5 (08:00 on weekdays)"
              help={FIELD_HELP.rule}
            >
              {(props) => (
                <Input
                  {...props}
                  {...register("timing.cronExpr")}
                  placeholder="0 8 * * 1-5"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                />
              )}
            </Field>
            <Field name="timing.timezone" label="Timezone" help={FIELD_HELP.timezone}>
              {(props) => (
                <Select {...props} {...register("timing.timezone")}>
                  {ZONES.map((zone) => (
                    <option key={zone} value={zone}>
                      {zone}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <CronPreview />
        </div>
      )}
    </div>
  );
}
