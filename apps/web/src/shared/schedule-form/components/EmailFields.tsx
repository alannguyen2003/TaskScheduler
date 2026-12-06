import { Controller, useFormContext } from "react-hook-form";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Textarea } from "@/shared/ui/textarea";
import type { ScheduleFormValues } from "../form-values";
import { Field } from "./field";
import { RecipientsField } from "./RecipientsField";

/** Email: recipients, subject, body and whether it is HTML (FR-031). */
export function EmailFields() {
  const { register, control } = useFormContext<ScheduleFormValues>();
  return (
    <div className="grid gap-4">
      <RecipientsField name="payload.to" label="To" hint="1–50 addresses; press Enter after each" />
      <div className="grid gap-4 sm:grid-cols-2">
        <RecipientsField name="payload.cc" label="Cc" />
        <RecipientsField name="payload.bcc" label="Bcc" />
      </div>
      <Field name="payload.subject" label="Subject">
        {(props) => <Input {...props} {...register("payload.subject")} maxLength={200} />}
      </Field>
      <Field
        name="payload.body"
        label="Body"
        hint="Up to 100 KB. HTML is sent as written and shown as source here."
      >
        {(props) => <Textarea {...props} {...register("payload.body")} rows={6} />}
      </Field>
      <Controller
        control={control}
        name="payload.isHtml"
        render={({ field }) => (
          <div className="flex items-center gap-2">
            <Checkbox
              id="email-is-html"
              ref={field.ref}
              checked={field.value}
              onCheckedChange={(checked) => field.onChange(checked === true)}
              onBlur={field.onBlur}
            />
            <Label htmlFor="email-is-html">Send as HTML</Label>
          </div>
        )}
      />
    </div>
  );
}
