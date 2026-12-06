import type { JsonObject } from "@sta/domain";

/** One row a FILE_IMPORT run stores (data-model §3.2). */
export interface ImportedRow {
  /** The upload reference or the path, exactly as the payload gave it. */
  readonly sourceFile: string;
  /** The data row's number in its file, from 1 (a CSV header is not a row). */
  readonly rowNumber: number;
  readonly dataset: string | null;
  /** CSV: column → string; JSON: the object as is. */
  readonly data: JsonObject;
}

/** A stored row, with the attempt that stored it. */
export interface StoredImportedRow extends ImportedRow {
  readonly attempt: number;
}

export interface ReplaceForAttemptInput {
  readonly runId: string;
  readonly attempt: number;
  readonly rows: readonly ImportedRow[];
}

/** `superseded`: a higher attempt of the run has already stored its rows; nothing was written. */
export type ReplaceOutcome = "stored" | "superseded";

/**
 * Obligations R1–R5 (specs/004-task-handlers/contracts/ports.md, research R8):
 * - after `stored`, `findByRun` returns exactly `rows`, all with `attempt` (R1);
 * - a higher attempt replaces every earlier row (R2);
 * - a lower attempt than the stored one returns `superseded` and changes nothing (R3);
 * - two concurrent calls for one run leave the rows of exactly one call (R4);
 * - a signal aborted when the call is made, or before commit, rejects with its reason and leaves
 *   the stored rows unchanged (R5).
 */
export interface ImportedRecordRepository {
  replaceForAttempt(input: ReplaceForAttemptInput, signal: AbortSignal): Promise<ReplaceOutcome>;
  /** The run's rows in the order they were stored. For tests and future read APIs. */
  findByRun(runId: string): Promise<StoredImportedRow[]>;
}

export const IMPORTED_RECORD_REPOSITORY = Symbol("IMPORTED_RECORD_REPOSITORY");
