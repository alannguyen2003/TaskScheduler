import { useState, type KeyboardEvent } from "react";
import { useController } from "react-hook-form";
import { XIcon } from "lucide-react";
import { Input } from "@/shared/ui/input";
import type { ScheduleFormValues } from "../form-values";
import { Field } from "./field";

type RecipientList = "payload.to" | "payload.cc" | "payload.bcc";

/** A token list of addresses: Enter, comma or leaving the input adds what was typed. */
export function RecipientsField({
  name,
  label,
  hint,
}: {
  name: RecipientList;
  label: string;
  hint?: string;
}) {
  const { field } = useController<ScheduleFormValues, RecipientList>({ name });
  const [draft, setDraft] = useState("");
  const recipients = field.value;

  function commit() {
    const added = draft
      .split(/[,;\s]+/)
      .map((part) => part.trim())
      .filter((part) => part !== "");
    setDraft("");
    if (added.length > 0) field.onChange([...recipients, ...added]);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && draft === "" && recipients.length > 0) {
      field.onChange(recipients.slice(0, -1));
    }
  }

  return (
    <Field name={name} label={label} {...(hint !== undefined ? { hint } : {})}>
      {(control) => (
        <div className="grid gap-2">
          {recipients.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label={`${label} recipients`}>
              {recipients.map((address, index) => (
                <li
                  key={`${address}-${index}`}
                  className="flex items-center gap-1 rounded-full bg-neutral-100 py-0.5 pr-1 pl-2.5 text-sm"
                >
                  {address}
                  <button
                    type="button"
                    aria-label={`Remove ${address}`}
                    className="rounded-full p-0.5 hover:bg-neutral-200"
                    onClick={() => field.onChange(recipients.filter((_, i) => i !== index))}
                  >
                    <XIcon className="size-3" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Input
            {...control}
            ref={field.ref}
            name={field.name}
            value={draft}
            inputMode="email"
            autoComplete="off"
            placeholder="name@example.com"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onBlur={() => {
              commit();
              field.onBlur();
            }}
          />
        </div>
      )}
    </Field>
  );
}
