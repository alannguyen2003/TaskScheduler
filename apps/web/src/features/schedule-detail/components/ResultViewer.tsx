import { TaskResultSchemas, type TaskType } from "@sta/contracts";
import { useState, type ReactNode } from "react";
import { groupDigits } from "@/shared/lib/time";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { CodeBlock } from "@/shared/ui/code-block";

const json = (value: unknown) => JSON.stringify(value, null, 2);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-all">{children}</dd>
    </div>
  );
}

function Layout({ type, result }: { type: TaskType; result: unknown }): ReactNode {
  switch (type) {
    case "FILE_READ": {
      const read = TaskResultSchemas.FILE_READ.parse(result);
      return (
        <div className="flex flex-col gap-2">
          <dl className="flex flex-col gap-1">
            <Field label="Path">
              <span className="font-mono break-all">{read.path}</span>
            </Field>
            <Field label="Size">{`${groupDigits(read.sizeBytes)} bytes`}</Field>
            <Field label="Content type">{read.mimeType}</Field>
            <Field label="Lines">{read.lineCount}</Field>
            <Field label="SHA-256">
              <span className="font-mono text-xs break-all">{read.sha256}</span>
            </Field>
          </dl>
          <CodeBlock text={read.preview} label="Preview" />
        </div>
      );
    }
    case "FILE_IMPORT": {
      const report = TaskResultSchemas.FILE_IMPORT.parse(result);
      return (
        <div className="flex flex-col gap-2 text-sm">
          <p>{`${report.total} files · ${report.succeeded} imported · ${report.failed} failed · ${report.rowsImported} rows`}</p>
          <ul className="flex flex-col gap-1">
            {report.files.map((file, i) => (
              <li key={`${file.ref}-${i}`} className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs break-all">{file.ref}</span>
                {file.status === "imported" ? (
                  <>
                    <Badge variant="success">Imported</Badge>
                    <span>{`${file.rows} rows`}</span>
                  </>
                ) : (
                  <>
                    <Badge variant="destructive">Failed</Badge>
                    <span>{`${file.error.code}: ${file.error.message}`}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      );
    }
    case "FORM_FILL":
      return (
        <CodeBlock text={json(TaskResultSchemas.FORM_FILL.parse(result).output)} label="Filled output" />
      );
    case "EMAIL": {
      const mail = TaskResultSchemas.EMAIL.parse(result);
      const list = (items: readonly string[]) =>
        items.length === 0 ? (
          <span className="text-muted-foreground">none</span>
        ) : (
          <ul>
            {items.map((item, i) => (
              <li key={`${item}-${i}`}>{item}</li>
            ))}
          </ul>
        );
      return (
        <dl className="flex flex-col gap-1">
          <Field label="Message id">
            <span className="font-mono text-xs break-all">{mail.messageId}</span>
          </Field>
          <Field label="Accepted">{list(mail.accepted)}</Field>
          <Field label="Rejected">{list(mail.rejected)}</Field>
        </dl>
      );
    }
  }
}

/** A successful run's result laid out for its type (spec US2-AS3), with the raw JSON on demand. */
export function ResultViewer({ type, result }: { type: TaskType; result: unknown }) {
  const [raw, setRaw] = useState(false);
  if (!TaskResultSchemas[type].safeParse(result).success) {
    return <CodeBlock text={json(result)} label="Result (raw)" />;
  }
  return (
    <section className="flex flex-col gap-2" aria-label="Result">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold">Result</h4>
        <Button variant="ghost" size="sm" aria-pressed={raw} onClick={() => setRaw((shown) => !shown)}>
          {raw ? "Hide raw" : "Show raw"}
        </Button>
      </div>
      <Layout type={type} result={result} />
      {raw && <CodeBlock text={json(result)} label="Raw result" />}
    </section>
  );
}
