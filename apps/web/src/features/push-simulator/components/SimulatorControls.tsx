import { useId } from "react";
import { useFormContext } from "react-hook-form";
import { FIELD_HELP } from "@/shared/lib/presentation";
import { Field } from "@/shared/schedule-form/components/field";
import type { ScheduleFormValues } from "@/shared/schedule-form/form-values";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { clampCount, MAX_COUNT, MIN_COUNT, type SendMode } from "../lib/simulation";

export interface SimulatorControlsProps {
  readonly count: number;
  readonly onCount: (count: number) => void;
  readonly mode: SendMode;
  readonly onMode: (mode: SendMode) => void;
  readonly onNewKey: () => void;
  /** A batch is in flight: every control is disabled (FR-007). */
  readonly busy: boolean;
}

/** Key (with New key), source, count and mode (contracts/web-ui.md §5.4). */
export function SimulatorControls(props: SimulatorControlsProps) {
  const { register } = useFormContext<ScheduleFormValues>();
  const id = useId();
  return (
    <section aria-labelledby={`${id}-step`} className="grid gap-4">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
        >
          1
        </span>
        <h2 id={`${id}-step`} className="text-base leading-7 font-semibold">
          Request
        </h2>
      </div>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <Field
          name="idempotencyKey"
          label="Idempotency key"
          hint="Repeats with this key name one schedule · e.g. order-42"
          help={FIELD_HELP.idempotencyKey}
        >
          {(control) => (
            <Input
              {...control}
              {...register("idempotencyKey")}
              readOnly={props.busy}
              autoComplete="off"
              className="font-mono"
            />
          )}
        </Field>
        <Button
          type="button"
          variant="outline"
          onClick={props.onNewKey}
          disabled={props.busy}
          className="mb-5"
        >
          New key
        </Button>
      </div>
      <Field
        name="source"
        label="Source"
        hint="The name of the pushing system · e.g. erp"
        help={FIELD_HELP.source}
      >
        {(control) => <Input {...control} {...register("source")} readOnly={props.busy} autoComplete="off" />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-count`}>Count</Label>
          <Input
            id={`${id}-count`}
            type="number"
            min={MIN_COUNT}
            max={MAX_COUNT}
            value={props.count}
            disabled={props.busy}
            onChange={(event) => props.onCount(clampCount(Number(event.target.value)))}
            aria-describedby={`${id}-count-hint`}
            className="w-28"
          />
          <p id={`${id}-count-hint`} className="text-xs text-muted-foreground">
            {MIN_COUNT}–{MAX_COUNT} requests
          </p>
        </div>
        <fieldset className="grid gap-2" disabled={props.busy}>
          <legend className="mb-1 text-sm font-medium text-foreground">Mode</legend>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name={`${id}-mode`}
                checked={props.mode === "sequential"}
                onChange={() => props.onMode("sequential")}
              />
              One after another
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name={`${id}-mode`}
                checked={props.mode === "concurrent"}
                onChange={() => props.onMode("concurrent")}
              />
              All at once
            </label>
          </div>
        </fieldset>
      </div>
    </section>
  );
}
