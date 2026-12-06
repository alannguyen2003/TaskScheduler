import { useMutation } from "@tanstack/react-query";
import { ALLOWED_UPLOAD_EXTENSIONS } from "@sta/contracts";
import { XIcon } from "lucide-react";
import { useId, useState, type ChangeEvent } from "react";
import { useController, useFormContext } from "react-hook-form";
import { uploadFiles } from "@/services/files.service";
import { describeError } from "@/shared/lib/error-message";
import { groupDigits } from "@/shared/lib/time";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Select } from "@/shared/ui/select";
import type { FileEntry, ScheduleFormValues } from "../form-values";
import { useScheduleFormSignals } from "../use-schedule-form";
import { Field, FieldMessage, useFieldError } from "./field";

const nameOf = (entry: FileEntry) => (entry.kind === "upload" ? entry.originalName : entry.path);

/**
 * File import (FR-031, FR-032, research R8): files are uploaded as soon as they are selected,
 * all-or-nothing; relative paths are added as rows of the same list (1–20 in total).
 */
export function FileImportFields() {
  const { register } = useFormContext<ScheduleFormValues>();
  const { field } = useController<ScheduleFormValues, "payload.files">({ name: "payload.files" });
  const signals = useScheduleFormSignals();
  const [path, setPath] = useState("");
  const uploadId = useId();
  const pathId = useId();
  const filesError = useFieldError("payload.files");
  const entries = field.value;

  const upload = useMutation({
    mutationFn: uploadFiles,
    onMutate: () => signals.setUploadsInFlight(true),
    onSettled: () => signals.setUploadsInFlight(false),
    onSuccess: (answer) => {
      const added: FileEntry[] = answer.files.map((file) => ({
        kind: "upload",
        fileRef: file.fileRef,
        originalName: file.originalName,
        sizeBytes: file.sizeBytes,
      }));
      field.onChange([...field.value, ...added]);
    },
  });

  function onSelect(event: ChangeEvent<HTMLInputElement>) {
    const selection = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (selection.length > 0) upload.mutate(selection);
  }

  function addPath() {
    const trimmed = path.trim();
    if (trimmed === "") return;
    field.onChange([...entries, { kind: "path", path: trimmed }]);
    setPath("");
  }

  function remove(index: number) {
    field.onChange(entries.filter((_, i) => i !== index));
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor={uploadId}>Upload files</Label>
        <Input
          id={uploadId}
          type="file"
          multiple
          accept={ALLOWED_UPLOAD_EXTENSIONS.join(",")}
          onChange={onSelect}
          disabled={upload.isPending}
          aria-describedby={`${uploadId}-hint`}
        />
        <p id={`${uploadId}-hint`} className="text-xs text-neutral-500">
          {ALLOWED_UPLOAD_EXTENSIONS.join(", ")}; uploaded as soon as you choose them
        </p>
        {upload.isPending && (
          <p className="text-sm text-neutral-600" role="status">
            Uploading…
          </p>
        )}
        {upload.isError && (
          <p role="alert" className="text-sm text-red-700">
            {describeError(upload.error).message}. No file from that selection was added.
          </p>
        )}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={pathId}>Relative path</Label>
        <div className="flex gap-2">
          <Input
            id={pathId}
            value={path}
            autoComplete="off"
            placeholder="data/customers.csv"
            onChange={(event) => setPath(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addPath();
              }
            }}
          />
          <Button type="button" variant="outline" onClick={addPath}>
            Add path
          </Button>
        </div>
      </div>

      <div className="grid gap-1.5">
        {entries.length > 0 ? (
          <ul aria-label="Files" className="divide-y rounded-md border border-neutral-200 text-sm">
            {entries.map((entry, index) => (
              <li
                key={`${nameOf(entry)}-${index}`}
                className="flex items-center justify-between gap-2 px-3 py-1.5"
              >
                <span className="flex items-baseline gap-2">
                  <span className="font-mono">{nameOf(entry)}</span>
                  <span className="text-xs text-neutral-500">
                    {entry.kind === "upload" ? `${groupDigits(entry.sizeBytes)} bytes` : "path"}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${nameOf(entry)}`}
                  className="rounded p-1 hover:bg-neutral-100"
                  onClick={() => remove(index)}
                >
                  <XIcon className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-500">No files yet: upload some or add a path (1–20).</p>
        )}
        <FieldMessage message={filesError} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="payload.format" label="Format">
          {(control) => (
            <Select {...control} {...register("payload.format")}>
              <option value="auto">Auto (from extension)</option>
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </Select>
          )}
        </Field>
        <Field name="payload.dataset" label="Dataset" hint="Optional label for the imported rows">
          {(control) => <Input {...control} {...register("payload.dataset")} autoComplete="off" />}
        </Field>
      </div>
    </div>
  );
}
