import { useId, type ReactNode } from "react";
import { get, useFormState } from "react-hook-form";
import { HelpTip } from "@/shared/ui/help-tip";
import { Label } from "@/shared/ui/label";
import type { ScheduleFormValues } from "../form-values";
import { errorSlot } from "../resolver";
import type { FormFieldName } from "../issue-paths";

/** The message of the error at `name` (a field array's own error sits under `.root`). */
export function useFieldError(name: FormFieldName): string | undefined {
  const { errors } = useFormState<ScheduleFormValues>();
  const node = get(errors, errorSlot(name)) as { message?: unknown } | undefined;
  return typeof node?.message === "string" ? node.message : undefined;
}

export interface FieldControlProps {
  readonly id: string;
  readonly "aria-invalid": boolean;
  readonly "aria-describedby"?: string;
}

/** A labelled control with its hint and its error message slot (R17: every input labelled). */
export function Field(props: {
  name: FormFieldName;
  label: ReactNode;
  hint?: ReactNode;
  /** A problem known before submit (for example a repeated key); the resolver's message wins. */
  liveError?: string | null;
  /** Keep the label for assistive technology only (rows under visible column headers). */
  srOnlyLabel?: boolean;
  /** A "?" button beside the label (006 R7); a `FIELD_HELP` entry fits. Never inside the label. */
  help?: { readonly term: string; readonly text: ReactNode };
  children: (control: FieldControlProps) => ReactNode;
}) {
  const id = useId();
  const error = useFieldError(props.name) ?? props.liveError ?? undefined;
  const hintId = props.hint !== undefined ? `${id}-hint` : undefined;
  const errorId = error !== undefined ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ");
  return (
    <div className="grid gap-1.5">
      {props.help === undefined ? (
        <Label htmlFor={id} className={props.srOnlyLabel === true ? "sr-only" : undefined}>
          {props.label}
        </Label>
      ) : (
        <div className="flex items-center gap-1">
          <Label htmlFor={id} className={props.srOnlyLabel === true ? "sr-only" : undefined}>
            {props.label}
          </Label>
          <HelpTip term={props.help.term}>{props.help.text}</HelpTip>
        </div>
      )}
      {props.children({
        id,
        "aria-invalid": error !== undefined,
        ...(describedBy !== "" ? { "aria-describedby": describedBy } : {}),
      })}
      {props.hint !== undefined && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {props.hint}
        </p>
      )}
      <FieldMessage id={errorId} message={error} />
    </div>
  );
}

/** An error line under a control; nothing when there is no error. */
export function FieldMessage({ id, message }: { id?: string | undefined; message: string | undefined }) {
  if (message === undefined) return null;
  return (
    <p id={id} className="text-sm text-danger-fg">
      {message}
    </p>
  );
}
