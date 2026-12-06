import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { useFormContext, useFormState } from "react-hook-form";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/shared/ui/collapsible";
import { Input } from "@/shared/ui/input";
import type { ScheduleFormValues } from "../form-values";
import { Field } from "./field";

/** Optional settings, collapsed by default; left empty, the system defaults apply (FR-035). */
export function AdvancedFields() {
  const { register } = useFormContext<ScheduleFormValues>();
  const { errors } = useFormState<ScheduleFormValues>({ name: "advanced" });
  const [open, setOpen] = useState(false);
  // A problem inside must never be hidden behind the collapsed section.
  const expanded = open || errors.advanced !== undefined;
  return (
    <Collapsible open={expanded} onOpenChange={setOpen} className="grid gap-3">
      <CollapsibleTrigger className="flex w-fit items-center gap-1 text-sm font-medium text-neutral-800">
        <ChevronDownIcon className={expanded ? "size-4 rotate-180" : "size-4"} aria-hidden />
        Advanced settings
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-4 sm:grid-cols-2">
        <Field name="advanced.maxAttempts" label="Max attempts" hint="1–10; empty uses the system default">
          {(control) => (
            <Input {...control} {...register("advanced.maxAttempts")} type="number" min={1} max={10} />
          )}
        </Field>
        <Field
          name="advanced.timeoutMs"
          label="Timeout (ms)"
          hint="1 000–300 000; empty uses the system default"
        >
          {(control) => (
            <Input {...control} {...register("advanced.timeoutMs")} type="number" min={1000} max={300000} />
          )}
        </Field>
      </CollapsibleContent>
    </Collapsible>
  );
}
