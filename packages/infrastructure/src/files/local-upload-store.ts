import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { UploadStore } from "@sta/application";
import { isFileRef } from "@sta/domain";

export interface LocalUploadStoreOptions {
  /** `UPLOADS_DIR`. multer writes temp files into its `.incoming` subdirectory. */
  readonly uploadsDir: string;
}

/** Where multer stores incoming files, inside the upload area so `rename` is atomic (R12). */
export const INCOMING_DIR = ".incoming";

/** A plain file name: no separator, NUL, `.` or `..` (U3). */
function isPlainName(name: string): boolean {
  return name !== "" && name !== "." && name !== ".." && !/[/\\\0]/.test(name);
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { highWaterMark: 64 * 1024 }) as AsyncIterable<Buffer>)
    hash.update(chunk);
  return hash.digest("hex");
}

/** Deletes a file, ignoring every error (best effort). Read-only files are made writable first (Windows). */
async function forceUnlink(path: string): Promise<void> {
  try {
    await chmod(path, 0o644);
  } catch {
    // missing, or not ours: unlink decides
  }
  try {
    await unlink(path);
  } catch {
    // best effort
  }
}

/**
 * The `UploadStore` over `UPLOADS_DIR` (research R12 step 4): a temp file in `.incoming` is hashed
 * as a stream, renamed to `<UPLOADS_DIR>/<ref>`, and made read-only (FR-017).
 */
export class LocalUploadStore implements UploadStore {
  readonly #uploadsDir: string;
  readonly #incomingDir: string;

  constructor(options: LocalUploadStoreOptions) {
    this.#uploadsDir = options.uploadsDir;
    this.#incomingDir = join(options.uploadsDir, INCOMING_DIR);
  }

  async commit(tempId: string, ref: string): Promise<{ readonly sha256: string }> {
    if (!isPlainName(tempId)) throw new Error("invalid temp file name");
    if (!isFileRef(ref)) throw new Error("invalid file reference");
    const source = join(this.#incomingDir, tempId);
    const target = join(this.#uploadsDir, ref);
    const sha256 = await sha256Of(source);
    await rename(source, target);
    await chmod(target, 0o444);
    return { sha256 };
  }

  async discard(tempIds: readonly string[]): Promise<void> {
    await Promise.all(
      tempIds.filter(isPlainName).map((tempId) => forceUnlink(join(this.#incomingDir, tempId))),
    );
  }

  async remove(refs: readonly string[]): Promise<void> {
    await Promise.all(refs.filter(isFileRef).map((ref) => forceUnlink(join(this.#uploadsDir, ref))));
  }
}
