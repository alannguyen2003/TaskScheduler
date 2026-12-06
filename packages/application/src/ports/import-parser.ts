import type { JsonObject } from "@sta/domain";

/**
 * Why a file could not be imported (research R7). `reason` is a fixed text chosen by the parser,
 * such as "unclosed quote" or "wrong number of values", never a library message or input text
 * (P2, FR-006). `row` is the data row (from 1), or `null` for the file as a whole or its header.
 */
export class ImportParseError extends Error {
  readonly row: number | null;
  readonly reason: string;

  constructor(row: number | null, reason: string) {
    super(reason);
    this.name = "ImportParseError";
    this.row = row;
    this.reason = reason;
  }
}

/**
 * Obligations P1–P4 (research R7):
 * - a valid CSV or JSON input resolves to its rows in order (P1);
 * - invalid input rejects with `ImportParseError`, whose reason has no input text (P2);
 * - an empty input rejects with the reason "file is empty" (P3);
 * - an aborted signal rejects with its reason within 1 s (P4).
 */
export interface ImportParser {
  /** CSV rows are column → string; JSON rows are the objects as is. */
  parse(bytes: Uint8Array, format: "csv" | "json", signal: AbortSignal): Promise<JsonObject[]>;
}

export const IMPORT_PARSER = Symbol("IMPORT_PARSER");
