import { UnsupportedFileTypeError, UploadTooLargeError } from "./errors.js";

// FILE_READ's `mimeType` and the upload rules (specs/004-task-handlers/data-model.md §1.3): from
// the extension only. The file's content is never sniffed.

const MEDIA_TYPES: ReadonlyMap<string, string> = new Map([
  ["txt", "text/plain"],
  ["log", "text/plain"],
  ["md", "text/markdown"],
  ["csv", "text/csv"],
  ["json", "application/json"],
  ["xml", "application/xml"],
  ["html", "text/html"],
  ["pdf", "application/pdf"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
]);

export const DEFAULT_MEDIA_TYPE = "application/octet-stream";

/**
 * The media type for a file name or relative path, by its lower-cased last extension. A name
 * without one (including a dot file such as `.txt`) is `application/octet-stream`.
 */
export function mediaTypeFor(name: string): string {
  const extension = extensionOf(name);
  return (extension === null ? undefined : MEDIA_TYPES.get(extension)) ?? DEFAULT_MEDIA_TYPE;
}

/**
 * The lower-cased last extension of a file name or relative path, without the dot, or `null`
 * when there is none (including a dot file such as `.txt`). Either separator ends a directory.
 */
export function extensionOf(name: string): string | null {
  const base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? null : base.slice(dot + 1).toLowerCase();
}

export const ALLOWED_UPLOAD_EXTENSIONS = [".csv", ".json", ".txt"] as const;

/** Declared types each allowed extension accepts, besides an empty or generic one (research R12). */
const COMPATIBLE_TYPES: ReadonlyMap<string, readonly string[]> = new Map([
  ["csv", ["text/csv", "application/csv", "text/x-csv", "application/vnd.ms-excel", "text/plain"]],
  ["json", ["application/json", "text/json", "text/plain"]],
  ["txt", ["text/plain"]],
]);

/** A declared type without its parameters (`; charset=…`), trimmed and lower-cased. */
function essence(declaredType: string): string {
  return (declaredType.split(";", 1)[0] ?? "").trim().toLowerCase();
}

/** Upload intake rules (research R12 step 2). */
export const UploadRules = Object.freeze({
  /**
   * The canonical media type for an upload, or throws: `UnsupportedFileTypeError` for an
   * extension outside the list or a declared type that contradicts it, `UploadTooLargeError`
   * over `maxBytes`. `index` is the file's position, for the error details.
   */
  check(name: string, declaredType: string, sizeBytes: number, maxBytes: number, index = 0): string {
    const extension = extensionOf(name);
    const compatible = extension === null ? undefined : COMPATIBLE_TYPES.get(extension);
    if (extension === null || compatible === undefined)
      throw new UnsupportedFileTypeError(index, "extension");
    const declared = essence(declaredType);
    if (declared !== "" && declared !== DEFAULT_MEDIA_TYPE && !compatible.includes(declared))
      throw new UnsupportedFileTypeError(index, "declared type");
    if (sizeBytes > maxBytes) throw new UploadTooLargeError(index, maxBytes);
    return mediaTypeFor(name);
  },
});
