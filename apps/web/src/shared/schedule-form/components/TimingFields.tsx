import { useId } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { useNow } from "@/shared/hooks/use-now";
import { browserZone, timezoneOptions, toLocalInputValue } from "@/shared/lib/time";
import { Input } from "@/shared/ui/input";
import { Select } from "@/shared/ui/select";
import type { ScheduleFormValues } from "../form-values";
import { onceTimeIsPast } from "../resolver";
import { useScheduleFormSignals } from "../use-schedule-form";
import { CronPreview } from "./CronPreview";
import { Field, FieldMessage, useFieldError } from "./field";

const ZONES = timezoneOptions();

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
        <legend className="mb-1 text-sm font-medium text-neutral-800">Timing</legend>
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-2" htmlFor={`${id}-once`}>
            <input id={`${id}-once`} type="radio" value="once" {...register("timing.kind")} />
            Once
          </label>
          <label className="flex items-center gap-2" htmlFor={`${id}-cron`}>
            <input id={`${id}-cron`} type="radio" value="cron" {...register("timing.kind")} />
            Recurring
          </label>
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
            <p role="status" className="text-sm text-amber-800">
              This time has passed. A resend of a key the system already knows still answers with its
              schedule; a new key is refused (SCHEDULE_IN_PAST).
            </p>
          )}
        </div>
      ) : (
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="timing.cronExpr" label="Rule" hint="minute hour day-of-month month day-of-week">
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
            <Field name="timing.timezone" label="Timezone">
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
