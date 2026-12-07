import { useFormContext } from "react-hook-form";
import { Input } from "@/shared/ui/input";
import { Select } from "@/shared/ui/select";
import type { ScheduleFormValues } from "../form-values";
import { Field } from "./field";

/** File read: relative path, encoding, preview length (FR-031). */
export function FileReadFields() {
  const { register } = useFormContext<ScheduleFormValues>();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field
          name="payload.path"
          label="Path"
          hint="Relative to the files folder, for example in/customers.csv · e.g. reports/daily.txt"
        >
          {(control) => <Input {...control} {...register("payload.path")} autoComplete="off" />}
        </Field>
      </div>
      <Field name="payload.encoding" label="Encoding">
        {(control) => (
          <Select {...control} {...register("payload.encoding")}>
            <option value="utf8">UTF-8</option>
            <option value="utf16le">UTF-16 LE</option>
            <option value="latin1">Latin-1</option>
            <option value="ascii">ASCII</option>
          </Select>
        )}
      </Field>
      <Field name="payload.previewChars" label="Preview length" hint="1–2 000 characters">
        {(control) => (
          <Input {...control} {...register("payload.previewChars")} type="number" min={1} max={2000} />
        )}
      </Field>
    </div>
  );
}
