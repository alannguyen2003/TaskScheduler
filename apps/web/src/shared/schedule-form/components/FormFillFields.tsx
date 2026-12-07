import { matchesFieldType, type FormFieldType } from "@sta/contracts";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useId } from "react";
import { Controller, useController, useFieldArray, useFormContext, useWatch } from "react-hook-form";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Select } from "@/shared/ui/select";
import { Textarea } from "@/shared/ui/textarea";
import { newRowId, rowKeyProblem, type FormFillRow, type ScheduleFormValues } from "../form-values";
import { Field, FieldMessage, useFieldError } from "./field";

const FIELD_TYPES: readonly FormFieldType[] = ["string", "number", "boolean", "date"];

type DataName = `payload.data.${string}`;

/** One generated data input for a template row, keyed by `rowId` (Clarifications Q4). */
function DataInput({ row }: { row: FormFillRow }) {
  const name: DataName = `payload.data.${row.rowId}`;
  const { field } = useController<ScheduleFormValues, DataName>({
    name,
    defaultValue: row.type === "boolean" ? false : null,
  });
  const label = row.key.trim();
  const hint = row.required
    ? row.default !== ""
      ? "required; empty uses the default"
      : "required"
    : "optional";
  const value = field.value;
  return (
    <Field name={name} label={label} hint={`${row.type}, ${hint}`}>
      {(control) => {
        if (row.type === "boolean") {
          return (
            <Checkbox
              {...control}
              ref={field.ref}
              checked={value === true}
              onCheckedChange={(checked) => field.onChange(checked === true)}
              onBlur={field.onBlur}
            />
          );
        }
        const text = value === null || value === undefined || typeof value === "boolean" ? "" : String(value);
        return (
          <Input
            {...control}
            ref={field.ref}
            name={field.name}
            type={row.type === "number" ? "number" : row.type === "date" ? "date" : "text"}
            aria-required={row.required}
            value={text}
            onBlur={field.onBlur}
            onChange={(event) => {
              const raw = event.target.value;
              if (raw === "") field.onChange(null);
              else field.onChange(row.type === "number" ? Number(raw) : raw);
            }}
          />
        );
      }}
    </Field>
  );
}

function jsonProblem(text: string): string | null {
  if (text.trim() === "") return "Enter the output shape as JSON";
  try {
    JSON.parse(text);
    return null;
  } catch (error) {
    return `Not valid JSON yet: ${error instanceof Error ? error.message : "syntax error"}`;
  }
}

/**
 * Form fill (FR-031): template rows (add, remove, reorder), the data inputs generated from them,
 * and the output shape as JSON text with a syntax check.
 */
export function FormFillFields() {
  const { control, register, getValues, setValue } = useFormContext<ScheduleFormValues>();
  const { fields, append, remove, move } = useFieldArray({ control, name: "payload.fields" });
  const rows = useWatch({ control, name: "payload.fields" });
  const outputJson = useWatch({ control, name: "payload.outputJson" });
  const rowsError = useFieldError("payload.fields");
  const rowsHintId = useId();

  /** A retyped row keeps its value only while it still fits (Clarifications Q4). */
  function retype(index: number, type: FormFieldType) {
    const row = getValues(`payload.fields.${index}`);
    const name: DataName = `payload.data.${row.rowId}`;
    if (!matchesFieldType(type, getValues(name))) {
      setValue(name, type === "boolean" ? false : null, { shouldDirty: true });
    }
  }

  return (
    <div className="grid gap-5">
      <section aria-labelledby="form-fill-fields" className="grid gap-2">
        <h3 id="form-fill-fields" className="text-sm font-medium text-foreground">
          Template fields
        </h3>
        <p id={rowsHintId} className="text-xs text-muted-foreground">
          Each field needs a key and a type · e.g. key customer, type text
        </p>
        <div
          className="hidden grid-cols-[1fr_8rem_5rem_1fr_auto] gap-2 text-xs text-muted-foreground sm:grid"
          aria-hidden
        >
          <span>Key</span>
          <span>Type</span>
          <span>Required</span>
          <span>Default</span>
          <span />
        </div>
        <ol className="grid gap-2">
          {fields.map((item, index) => {
            const n = index + 1;
            return (
              <li key={item.id} className="grid items-start gap-2 sm:grid-cols-[1fr_8rem_5rem_1fr_auto]">
                <Field
                  name={`payload.fields.${index}.key`}
                  label={`Key of field ${n}`}
                  srOnlyLabel
                  liveError={rows[index] !== undefined ? rowKeyProblem(rows, index) : null}
                >
                  {(props) => (
                    <Input
                      {...props}
                      aria-describedby={[props["aria-describedby"], rowsHintId].filter(Boolean).join(" ")}
                      {...register(`payload.fields.${index}.key`)}
                      autoComplete="off"
                    />
                  )}
                </Field>
                <Field name={`payload.fields.${index}.type`} label={`Type of field ${n}`} srOnlyLabel>
                  {(props) => (
                    <Select
                      {...props}
                      {...register(`payload.fields.${index}.type`, {
                        onChange: (event: { target: { value: FormFieldType } }) =>
                          retype(index, event.target.value),
                      })}
                    >
                      {FIELD_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Controller
                  control={control}
                  name={`payload.fields.${index}.required`}
                  render={({ field }) => (
                    <div className="flex h-9 items-center">
                      <Label htmlFor={`${item.id}-required`} className="sr-only">
                        {`Field ${n} required`}
                      </Label>
                      <Checkbox
                        id={`${item.id}-required`}
                        ref={field.ref}
                        checked={field.value}
                        onCheckedChange={(checked) => field.onChange(checked === true)}
                        onBlur={field.onBlur}
                      />
                    </div>
                  )}
                />
                <Field name={`payload.fields.${index}.default`} label={`Default of field ${n}`} srOnlyLabel>
                  {(props) => (
                    <Input
                      {...props}
                      {...register(`payload.fields.${index}.default`)}
                      placeholder="none"
                      autoComplete="off"
                    />
                  )}
                </Field>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move field ${n} up`}
                    disabled={index === 0}
                    onClick={() => move(index, index - 1)}
                  >
                    <ArrowUpIcon aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move field ${n} down`}
                    disabled={index === fields.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    <ArrowDownIcon aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove field ${n}`}
                    onClick={() => remove(index)}
                  >
                    <Trash2Icon aria-hidden />
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
        <FieldMessage message={rowsError} />
        <Button
          type="button"
          variant="outline"
          className="w-fit"
          onClick={() => append({ rowId: newRowId(), key: "", type: "string", required: false, default: "" })}
        >
          <PlusIcon aria-hidden />
          Add field
        </Button>
      </section>

      <section aria-labelledby="form-fill-data" className="grid gap-3">
        <h3 id="form-fill-data" className="text-sm font-medium text-foreground">
          Data
        </h3>
        <p className="text-xs text-muted-foreground">A value for each key · e.g. customer = Ada</p>
        {rows.some((_row, index) => rowKeyProblem(rows, index) === null) ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {rows.map((row, index) =>
              rowKeyProblem(rows, index) === null ? <DataInput key={row.rowId} row={row} /> : null,
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Give a field a key to fill in its value.</p>
        )}
      </section>

      <Field
        name="payload.outputJson"
        label="Output shape (JSON)"
        hint={'Use {{key}} to insert a field\'s value · e.g. { "name": "string" }'}
        liveError={jsonProblem(outputJson)}
      >
        {(props) => (
          <Textarea {...props} {...register("payload.outputJson")} rows={6} className="font-mono" />
        )}
      </Field>
    </div>
  );
}
