import type { TaskType } from "@sta/contracts";
import { CircleCheck } from "lucide-react";
import { useId } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { taskTypePresentation } from "@/shared/lib/presentation";
import { cn } from "@/shared/lib/utils";
import { TaskTypeIcon } from "@/shared/ui/task-type-icon";
import { switchType, TASK_TYPES, type ScheduleFormValues } from "../form-values";
import { EmailFields } from "./EmailFields";
import { FileImportFields } from "./FileImportFields";
import { FileReadFields } from "./FileReadFields";
import { FormFillFields } from "./FormFillFields";

export interface TaskTypeFieldsProps {
  readonly disabled?: boolean;
  /**
   * Which part to render: the type cards, the chosen type's fields, or both (the 005 layout,
   * used by the push simulator). The create screen puts each part in its own section.
   */
  readonly part?: "choice" | "fields" | "all";
}

/** The task type choice as cards (FR-030, FR-041), then only that type's fields. */
export function TaskTypeFields({ disabled = false, part = "all" }: TaskTypeFieldsProps) {
  const form = useFormContext<ScheduleFormValues>();
  const type = useWatch<ScheduleFormValues, "type">({ name: "type" });
  const id = useId();

  function choose(next: TaskType) {
    if (next === form.getValues("type")) return;
    // reset() re-seeds the field arrays; defaults are kept so "dirty" still means "changed".
    form.reset(switchType(form.getValues(), next), { keepDefaultValues: true });
  }

  const choice = (
    <fieldset className="grid gap-2" disabled={disabled}>
      <legend className={cn("mb-1 text-sm font-medium text-foreground", part === "choice" && "sr-only")}>
        Task type
      </legend>
      {/* Native radios inside the cards: arrow keys move the choice, as in any radio group (R8). */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {TASK_TYPES.map((option) => {
          const { name, description } = taskTypePresentation(option);
          const selected = option === type;
          const nameId = `${id}-${option}-name`;
          const descriptionId = `${id}-${option}-description`;
          return (
            <label
              key={option}
              className={cn(
                "relative flex cursor-pointer items-start gap-3 rounded-lg border bg-surface p-3 text-sm",
                "motion-safe:transition-colors hover:bg-surface-muted/60",
                "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2",
                "has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50",
                selected ? "border-primary ring-1 ring-primary" : "border-border-strong",
              )}
            >
              <input
                type="radio"
                name="task-type"
                value={option}
                checked={selected}
                onChange={() => choose(option)}
                aria-labelledby={nameId}
                aria-describedby={descriptionId}
                className="sr-only"
              />
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-muted">
                <TaskTypeIcon type={option} />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5 pr-5">
                <span id={nameId} className="font-medium text-foreground">
                  {name}
                </span>
                <span id={descriptionId} className="text-xs text-muted-foreground">
                  {description}
                </span>
              </span>
              {selected && (
                <CircleCheck className="absolute top-3 right-3 size-4 text-foreground" aria-hidden />
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );

  const fields = (
    <>
      {type === "FILE_READ" && <FileReadFields />}
      {type === "FILE_IMPORT" && <FileImportFields />}
      {type === "FORM_FILL" && <FormFillFields />}
      {type === "EMAIL" && <EmailFields />}
    </>
  );

  if (part === "choice") return choice;
  if (part === "fields") return <div className="grid gap-4">{fields}</div>;
  return (
    <div className="grid gap-4">
      {choice}
      {fields}
    </div>
  );
}
