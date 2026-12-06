import { ImportParseError, type ImportParser } from "@sta/application";
import { isJsonObject, type JsonObject } from "@sta/domain";
import { CsvError, parse, type Options, type Parser } from "csv-parse";

// The FILE_IMPORT parser (research R7). Every failure is an `ImportParseError` with a fixed
// reason: library messages, which quote the input, are discarded (P2, FR-006).

/** Characters per write: the signal is checked, and timers may run, between slices. */
const SLICE_CHARS = 64 * 1024;

const CSV_OPTIONS: Options = {
  bom: true,
  skip_empty_lines: true,
  // The adapter checks the column count itself, so it knows the exact data row.
  relax_column_count: true,
  columns: false,
  // Without it, csv-parse keeps the first line ending it meets (T066 spike).
  record_delimiter: ["\r\n", "\n", "\r"],
};

/** `CsvError` codes → fixed reasons (T066 spike). */
const CSV_REASONS: Readonly<Record<string, string>> = {
  CSV_QUOTE_NOT_CLOSED: "unclosed quote",
  INVALID_OPENING_QUOTE: "invalid quote",
  CSV_INVALID_CLOSING_QUOTE: "invalid quote",
};

/** Strict UTF-8; the default `ignoreBOM: false` drops a leading BOM. */
function decode(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) throw new ImportParseError(null, "file is empty");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ImportParseError(null, "not valid UTF-8");
  }
}

function checkHeader(header: readonly string[]): void {
  const seen = new Set<string>();
  for (const name of header) {
    if (name.trim() === "") throw new ImportParseError(null, "header: empty column name");
    if (seen.has(name)) throw new ImportParseError(null, "header: repeated column name");
    seen.add(name);
  }
}

/** Resolves once the parser can take more input, or has been destroyed. */
function writable(parser: Parser): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      parser.off("drain", done);
      parser.off("close", done);
      resolve();
    };
    parser.once("drain", done);
    parser.once("close", done);
  });
}

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** `ImportParser` for CSV (csv-parse) and JSON (`JSON.parse`), research R7. */
export class CsvJsonImportParser implements ImportParser {
  async parse(bytes: Uint8Array, format: "csv" | "json", signal: AbortSignal): Promise<JsonObject[]> {
    signal.throwIfAborted();
    const text = decode(bytes);
    return format === "csv" ? this.#csv(text, signal) : this.#json(text, signal);
  }

  async #csv(text: string, signal: AbortSignal): Promise<JsonObject[]> {
    const parser = parse(CSV_OPTIONS);
    const onAbort = (): void => {
      parser.destroy(signal.reason as Error);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    const writing = (async () => {
      for (let start = 0; start < text.length && !parser.destroyed; start += SLICE_CHARS) {
        if (!parser.write(text.slice(start, start + SLICE_CHARS))) await writable(parser);
        await nextTurn();
      }
      if (!parser.destroyed) parser.end();
    })();
    // A failed or aborted parse destroys the parser; the writer just stops.
    writing.catch(() => undefined);

    let header: string[] | undefined;
    const rows: JsonObject[] = [];
    try {
      for await (const record of parser as AsyncIterable<string[]>) {
        if (header === undefined) {
          checkHeader(record);
          header = record;
          continue;
        }
        if (record.length !== header.length)
          throw new ImportParseError(rows.length + 1, "wrong number of values");
        const row: JsonObject = {};
        header.forEach((name, index) => {
          row[name] = record[index] ?? "";
        });
        rows.push(row);
      }
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (error instanceof ImportParseError) throw error;
      if (error instanceof CsvError)
        throw new ImportParseError(
          header === undefined ? null : rows.length + 1,
          CSV_REASONS[error.code] ?? "malformed CSV",
        );
      throw error;
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (!parser.destroyed) parser.destroy();
    }
    if (header === undefined) throw new ImportParseError(null, "file is empty");
    signal.throwIfAborted();
    return rows;
  }

  #json(text: string, signal: AbortSignal): Promise<JsonObject[]> {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new ImportParseError(null, "not valid JSON");
    }
    signal.throwIfAborted();
    if (!Array.isArray(value)) throw new ImportParseError(null, "top level is not an array");
    const rows: JsonObject[] = [];
    for (const [index, item] of (value as unknown[]).entries()) {
      if (!isJsonObject(item)) throw new ImportParseError(index + 1, "not an object");
      rows.push(item);
    }
    return Promise.resolve(rows);
  }
}
