import type { FileReadEncoding } from "@sta/domain";

/**
 * The read side of the two file areas (specs/004-task-handlers/contracts/ports.md): `files` is the
 * operator-managed read area (`FILES_BASE_DIR`), `uploads` holds the api's uploads (`UPLOADS_DIR`).
 */
export type FileArea = "files" | "uploads";

/** A file named by its area and a path relative to it (the 002 path grammar). */
export interface FileLocation {
  readonly area: FileArea;
  readonly relativePath: string;
}

export type FileStoreFailure = "not_found" | "denied" | "too_large" | "io";

/**
 * Why a file could not be read. The message is the reason only, never a path or file content
 * (F5); executors turn it into a `TaskError` that names the path as the payload gave it.
 */
export class FileStoreError extends Error {
  readonly reason: FileStoreFailure;

  constructor(reason: FileStoreFailure) {
    super(reason);
    this.name = "FileStoreError";
    this.reason = reason;
  }
}

export interface FileSummary {
  readonly sizeBytes: number;
  readonly lineCount: number;
  /** Lower-case hex SHA-256 of the raw bytes. */
  readonly sha256: string;
  /** The first `previewChars` code points of the decoded text. */
  readonly preview: string;
}

export interface SummarizeOptions {
  readonly encoding: FileReadEncoding;
  readonly previewChars: number;
}

export interface ReadBytesOptions {
  readonly maxBytes: number;
}

/**
 * Obligations F1–F5:
 * - a path resolves inside its area; anything outside it, links included, is `denied` and
 *   nothing is read (F1);
 * - a missing target, or one that is not a regular file, is `not_found` (F2);
 * - `summarize` follows research R6 (F3);
 * - an aborted signal rejects with the signal's reason within 1 s (F4);
 * - errors never carry file content (F5).
 */
export interface FileStore {
  /** One streaming pass over the file (research R6). */
  summarize(location: FileLocation, options: SummarizeOptions, signal: AbortSignal): Promise<FileSummary>;
  /** The whole file. Rejects `too_large` before reading anything when its size exceeds `maxBytes`. */
  readBytes(location: FileLocation, options: ReadBytesOptions, signal: AbortSignal): Promise<Uint8Array>;
}

export const FILE_STORE = Symbol("FILE_STORE");
