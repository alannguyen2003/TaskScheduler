import { createPayloadSchemas, DEFAULT_SCHEDULE_LIMITS, type TaskType } from "@sta/contracts";
import type { ReactNode } from "react";
import { CodeBlock } from "@/shared/ui/code-block";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";

const PAYLOADS = createPayloadSchemas(DEFAULT_SCHEDULE_LIMITS);
const json = (value: unknown) => JSON.stringify(value, null, 2);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[10rem_minmax(0,1fr)] xl:grid-cols-[8rem_minmax(0,1fr)] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

function List({ items, empty = "—" }: { items: readonly string[]; empty?: string }) {
  if (items.length === 0) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <ul className="flex flex-col gap-0.5">
      {items.map((item, i) => (
        <li key={`${item}-${i}`}>{item}</li>
      ))}
    </ul>
  );
}

/**
 * The stored input, laid out for its task type, as plain text only (FR-009, research R12). An
 * input that does not match its schema is shown raw.
 */
export function PayloadView({ type, payload }: { type: TaskType; payload: unknown }) {
  const parsed = PAYLOADS[type].safeParse(payload);
  if (!parsed.success) return <CodeBlock text={json(payload)} label="Input (raw)" />;

  switch (type) {
    case "EMAIL": {
      const email = PAYLOADS.EMAIL.parse(payload);
      return (
        <dl className="flex flex-col gap-2">
          <Field label="To">
            <List items={email.to} />
          </Field>
          <Field label="Cc">
            <List items={email.cc} />
          </Field>
          <Field label="Bcc">
            <List items={email.bcc} />
          </Field>
          <Field label="Subject">{email.subject}</Field>
          <Field label="Body">
            <CodeBlock text={email.body} label={email.isHtml ? "HTML source" : "Plain text"} />
          </Field>
        </dl>
      );
    }
    case "FILE_READ": {
      const read = PAYLOADS.FILE_READ.parse(payload);
      return (
        <dl className="flex flex-col gap-2">
          <Field label="Path">
            <span className="font-mono break-all">{read.path}</span>
          </Field>
          <Field label="Encoding">{read.encoding}</Field>
          <Field label="Preview length">{read.previewChars} characters</Field>
        </dl>
      );
    }
    case "FILE_IMPORT": {
      const files = PAYLOADS.FILE_IMPORT.parse(payload);
      return (
        <dl className="flex flex-col gap-2">
          <Field label="Files">
            <List items={files.files.map((file) => file.fileRef ?? file.path ?? "")} />
          </Field>
          <Field label="Format">{files.format}</Field>
          <Field label="Dataset">{files.dataset ?? <span className="text-muted-foreground">—</span>}</Field>
        </dl>
      );
    }
    case "FORM_FILL": {
      const form = PAYLOADS.FORM_FILL.parse(payload);
      return (
        <div className="flex flex-col gap-4">
          <Table aria-label="Template fields">
            <TableHeader>
              <TableRow>
                <TableHead>Key</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Required</TableHead>
                <TableHead>Default</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {form.template.fields.map((field) => (
                <TableRow key={field.key}>
                  <TableCell className="font-mono">{field.key}</TableCell>
                  <TableCell>{field.type}</TableCell>
                  <TableCell>{field.required ? "Yes" : "No"}</TableCell>
                  <TableCell className="font-mono">
                    {"default" in field ? json(field.default) : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Table aria-label="Data">
            <TableHeader>
              <TableRow>
                <TableHead>Key</TableHead>
                <TableHead>Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {Object.entries(form.data).map(([key, value]) => (
                <TableRow key={key}>
                  <TableCell className="font-mono">{key}</TableCell>
                  <TableCell className="font-mono">{json(value)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <CodeBlock text={json(form.template.output)} label="Output shape" />
        </div>
      );
    }
  }
}
