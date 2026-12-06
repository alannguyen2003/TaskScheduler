/**
 * The write side of the upload area (specs/004-task-handlers/contracts/ports.md#uploadstore).
 * Obligations:
 * - U1: after `commit`, `FileStore` reads `{ area: "uploads", relativePath: ref }` with the temp
 *   file's bytes, and the returned SHA-256 is theirs;
 * - U2: after `commit` the temp file is gone; after `discard` or `remove` the files are gone;
 * - U3: a `tempId` must be a plain file name (in `.incoming`) and a `ref` a `FileRef`;
 *   anything else rejects and touches nothing.
 */
export interface UploadStore {
  /** Hashes the temp file, moves it into the upload area as `ref`, and makes it read-only. */
  commit(tempId: string, ref: string): Promise<{ readonly sha256: string }>;
  /** Deletes temp files. Best effort: never rejects. */
  discard(tempIds: readonly string[]): Promise<void>;
  /** Deletes committed files (the rollback after a failed insert). Best effort: never rejects. */
  remove(refs: readonly string[]): Promise<void>;
}

export const UPLOAD_STORE = Symbol("UPLOAD_STORE");
