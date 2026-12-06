import { clipErrorMessage, TaskError } from "./task-error.js";

// FILE_IMPORT's run outcome (FR-022, FR-023, research R9).

export type ImportFileOutcome =
  | { readonly ref: string; readonly status: "imported"; readonly rows: number }
  | { readonly ref: string; readonly status: "failed"; readonly error: TaskError };

export type ImportFileReport =
  | { readonly ref: string; readonly status: "imported"; readonly rows: number }
  | {
      readonly ref: string;
      readonly status: "failed";
      readonly error: { readonly code: string; readonly message: string };
    };

/** A successful run's `result` (contracts `FileImportResultSchema`). */
export interface FileImportReport {
  readonly total: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly rowsImported: number;
  /** In payload order; `ref` is the reference or path exactly as given. */
  readonly files: ImportFileReport[];
}

export type ImportOutcome =
  | { readonly kind: "success"; readonly result: FileImportReport }
  | { readonly kind: "failure"; readonly error: TaskError };

/**
 * Success when at least one file was imported, with every file's outcome. When every file failed,
 * a run-level error with the first file's code, the message `All N files failed; first: …`, and
 * retryable if any file's failure was retryable.
 */
export function importOutcome(entries: readonly ImportFileOutcome[]): ImportOutcome {
  const [first] = entries;
  if (first === undefined) throw new RangeError("importOutcome needs at least one file");
  let succeeded = 0;
  let rowsImported = 0;
  const files = entries.map((entry): ImportFileReport => {
    if (entry.status === "imported") {
      succeeded += 1;
      rowsImported += entry.rows;
      return { ref: entry.ref, status: "imported", rows: entry.rows };
    }
    return {
      ref: entry.ref,
      status: "failed",
      error: { code: entry.error.code, message: entry.error.message },
    };
  });
  // `first.status` is checked too so TypeScript knows it failed below (it must, if none succeeded).
  if (succeeded > 0 || first.status === "imported") {
    return {
      kind: "success",
      result: { total: entries.length, succeeded, failed: entries.length - succeeded, rowsImported, files },
    };
  }
  const retryable = entries.some((entry) => entry.status === "failed" && entry.error.retryable);
  const message = clipErrorMessage(`All ${entries.length} files failed; first: ${first.error.message}`);
  return { kind: "failure", error: new TaskError(first.error.code, message, retryable) };
}
