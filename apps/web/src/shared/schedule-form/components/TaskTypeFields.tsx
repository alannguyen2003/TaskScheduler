import type { TaskType } from "@sta/contracts";
import { useFormContext, useWatch } from "react-hook-form";
import { taskTypeLabel } from "@/shared/lib/labels";
import { cn } from "@/shared/lib/utils";
import { switchType, TASK_TYPES, type ScheduleFormValues } from "../form-values";
import { EmailFields } from "./EmailFields";
import { FileImportFields } from "./FileImportFields";
import { FileReadFields } from "./FileReadFields";
import { FormFillFields } from "./FormFillFields";

/** The task type choice (FR-030), then only that type's fields. */
export function TaskTypeFields({ disabled = false }: { disabled?: boolean }) {
  const form = useFormContext<ScheduleFormValues>();
  const type = useWatch<ScheduleFormValues, "type">({ name: "type" });

  function choose(next: TaskType) {
    if (next === form.getValues("type")) return;
    // reset() re-seeds the field arrays; defaults are kept so "dirty" still means "changed".
    form.reset(switchType(form.getValues(), next), { keepDefaultValues: true });
  }

  return (
    <div className="grid gap-4">
      <fieldset className="grid gap-2" disabled={disabled}>
        <legend className="mb-1 text-sm font-medium text-neutral-800">Task type</legend>
        <div className="flex flex-wrap gap-2">
          {TASK_TYPES.map((option) => (
            <label
              key={option}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm",
                option === type
                  ? "border-neutral-900 bg-neutral-900 text-white"
                  : "border-neutral-200 bg-white",
              )}
            >
              <input
                type="radio"
                name="task-type"
                value={option}
                checked={option === type}
                onChange={() => choose(option)}
                className="sr-only"
              />
              {taskTypeLabel(option)}
            </label>
          ))}
        </div>
      </fieldset>
      {type === "FILE_READ" && <FileReadFields />}
      {type === "FILE_IMPORT" && <FileImportFields />}
      {type === "FORM_FILL" && <FormFillFields />}
      {type === "EMAIL" && <EmailFields />}
    </div>
  );
}
