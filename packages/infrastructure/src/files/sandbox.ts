import { constants } from "node:fs";
import { open, realpath, type FileHandle } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { FileStoreError } from "@sta/application";
import { pathProblem } from "@sta/domain";

// Sandboxed file access (specs/004-task-handlers/research.md R5). Every failure becomes a
// `FileStoreError` whose message is the reason only, never the path (F5).

const windows = process.platform === "win32";

/** `O_NOFOLLOW` where the platform defines it (not on Windows). */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

/** Step 6: the error mapping of R5 steps 3 and 5; anything unexpected is `io` (retryable). */
export function fileStoreErrorOf(error: unknown): FileStoreError {
  if (error instanceof FileStoreError) return error;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  switch (code) {
    case "ENOENT":
    case "ENOTDIR":
    case "EISDIR":
      return new FileStoreError("not_found");
    case "EACCES":
    case "EPERM":
    case "ELOOP":
      return new FileStoreError("denied");
    default:
      return new FileStoreError("io");
  }
}

/** Whether `path` lies strictly below `root`. Case-insensitive on Windows (developer machines). */
function isInside(root: string, path: string): boolean {
  const base = root.endsWith(sep) ? root : root + sep;
  return windows ? path.toLowerCase().startsWith(base.toLowerCase()) : path.startsWith(base);
}

/** One file area. Its root goes through `realpath` once, on first use (it is checked at startup). */
export class Sandbox {
  readonly #configuredRoot: string;
  #realRoot: Promise<string> | undefined;

  constructor(configuredRoot: string) {
    this.#configuredRoot = configuredRoot;
  }

  #root(): Promise<string> {
    this.#realRoot ??= realpath(this.#configuredRoot).catch((error: unknown) => {
      // Not cached: an area that is missing now (an unmounted volume) may come back.
      this.#realRoot = undefined;
      throw error;
    });
    return this.#realRoot;
  }

  /** Steps 1–4: the real path of `relativePath`, provably inside the area. Opens nothing. */
  async resolveInside(relativePath: string): Promise<string> {
    if (pathProblem(relativePath) !== null) throw new FileStoreError("denied");
    let root: string;
    try {
      root = await this.#root();
    } catch {
      // The area itself is unavailable: an operational fault, not a missing file.
      throw new FileStoreError("io");
    }
    const candidate = resolve(root, relativePath);
    if (!isInside(root, candidate)) throw new FileStoreError("denied");
    let real: string;
    try {
      real = await realpath(candidate);
    } catch (error) {
      throw fileStoreErrorOf(error);
    }
    // A link that leaves the area: refused before anything is opened.
    if (!isInside(root, real)) throw new FileStoreError("denied");
    return real;
  }
}

export interface OpenedFile {
  readonly handle: FileHandle;
  readonly sizeBytes: number;
}

/**
 * Step 5: opens a resolved path without following a link and checks it is a regular file of at
 * most `maxBytes` (when given). The caller closes the handle.
 */
export async function openRegularFile(
  real: string,
  options: { readonly maxBytes?: number } = {},
): Promise<OpenedFile> {
  let handle: FileHandle;
  try {
    handle = await open(real, OPEN_FLAGS);
  } catch (error) {
    throw fileStoreErrorOf(error);
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) throw new FileStoreError("not_found");
    if (options.maxBytes !== undefined && stats.size > options.maxBytes)
      throw new FileStoreError("too_large");
    return { handle, sizeBytes: stats.size };
  } catch (error) {
    await handle.close();
    throw fileStoreErrorOf(error);
  }
}
