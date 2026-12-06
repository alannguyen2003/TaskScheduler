import type { ImportParser } from "@sta/application";
import { describeImportParserContract } from "@sta/application/testing";
import { describe, expect, it } from "vitest";
import { CsvJsonImportParser } from "./csv-json-import-parser.js";

// 004 T070: the real parser meets P1–P4. P4's blocking variant wraps it so the parse waits for
// the signal (a real parse of the fixtures is too quick to abort midway).

class WaitsForAbort implements ImportParser {
  constructor(private readonly inner: ImportParser) {}

  async parse(bytes: Uint8Array, format: "csv" | "json", signal: AbortSignal) {
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    return this.inner.parse(bytes, format, signal);
  }
}

describeImportParserContract({ describe, it, expect }, "CsvJsonImportParser", {
  make: () => new CsvJsonImportParser(),
  makeBlocking: () => new WaitsForAbort(new CsvJsonImportParser()),
});
