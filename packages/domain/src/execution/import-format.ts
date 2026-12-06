import type { ImportFormat } from "../schedules/payloads/views.js";
import { extensionOf } from "../files/media-types.js";

/**
 * The format a FILE_IMPORT file is parsed as (FR-019, US4 scenario 9): a requested `csv` or
 * `json` wins; with `auto`, a `.csv` or `.json` extension (any case) decides; failing that, the
 * first non-blank character of the text: `[` is JSON, anything else CSV. `name` is the upload's
 * original name or the path entry.
 */
export function resolveImportFormat(requested: ImportFormat, name: string, text: string): "csv" | "json" {
  if (requested !== "auto") return requested;
  const extension = extensionOf(name);
  if (extension === "csv" || extension === "json") return extension;
  // trimStart also drops a BOM (U+FEFF counts as white space).
  return text.trimStart().startsWith("[") ? "json" : "csv";
}
