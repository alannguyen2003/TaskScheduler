import type { JsonObject } from "@sta/domain";
import { ImportParseError, type ImportParser } from "../ports/import-parser.js";

/** What a scripted input gives: rows, a parse error, or a parse that waits for the abort. */
export type ScriptedParse = readonly JsonObject[] | ImportParseError | "block";

const decoder = new TextDecoder();

async function untilAborted(signal: AbortSignal): Promise<never> {
  await new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
  throw signal.reason;
}

/**
 * An `ImportParser` for tests, keyed by the input's text: each scripted text gives its rows, its
 * `ImportParseError`, or blocks until the signal aborts. An empty input is always "file is empty"
 * (P3); any other unscripted input is an "unscripted input" error, so a test cannot pass by
 * accident.
 */
export class ScriptedImportParser implements ImportParser {
  readonly #script = new Map<string, ScriptedParse>();
  #fallback: ScriptedParse | undefined;
  /** Every call's text and format, in order. */
  readonly calls: { readonly text: string; readonly format: "csv" | "json" }[] = [];

  /** Scripts what `text` gives. */
  on(text: string, outcome: ScriptedParse): this {
    this.#script.set(text, outcome);
    return this;
  }

  /** What any unscripted, non-empty input gives. */
  otherwise(outcome: ScriptedParse): this {
    this.#fallback = outcome;
    return this;
  }

  async parse(bytes: Uint8Array, format: "csv" | "json", signal: AbortSignal): Promise<JsonObject[]> {
    signal.throwIfAborted();
    const text = decoder.decode(bytes);
    this.calls.push({ text, format });
    if (bytes.byteLength === 0) throw new ImportParseError(null, "file is empty");
    const outcome =
      this.#script.get(text) ?? this.#fallback ?? new ImportParseError(null, "unscripted input");
    if (outcome === "block") return untilAborted(signal);
    if (outcome instanceof ImportParseError) throw outcome;
    return Promise.resolve(outcome.map((row) => JSON.parse(JSON.stringify(row)) as JsonObject));
  }
}
