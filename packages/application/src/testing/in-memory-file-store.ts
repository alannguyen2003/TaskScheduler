import { isFileRef, LineTally, pathProblem, PreviewCollector, type FileReadEncoding } from "@sta/domain";
import {
  FileStoreError,
  type FileArea,
  type FileLocation,
  type FileStore,
  type FileSummary,
  type ReadBytesOptions,
  type SummarizeOptions,
} from "../ports/file-store.js";
import type { UploadStore } from "../ports/upload-store.js";

export interface InMemoryFileStoreOptions {
  /** Every read waits until its signal aborts, then rejects with the reason (X4/F4 tests). */
  readonly blockUntilAbort?: boolean;
}

/** Waits for the abort, then throws the signal's own reason (F4). */
async function untilAborted(signal: AbortSignal): Promise<never> {
  await new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
  throw signal.reason;
}

/**
 * Decodes like Node's `StringDecoder` without `node:*` (application rules): `utf8` and `utf16le`
 * through a non-fatal `TextDecoder` (invalid bytes become U+FFFD), `latin1` byte for code point,
 * and `ascii` the same with the high bit cleared.
 */
function decode(content: Uint8Array, encoding: FileReadEncoding): string {
  switch (encoding) {
    case "utf8":
      return new TextDecoder("utf-8").decode(content);
    case "utf16le":
      return new TextDecoder("utf-16le").decode(content);
    case "latin1":
      return Array.from(content, (byte) => String.fromCharCode(byte)).join("");
    case "ascii":
      return Array.from(content, (byte) => String.fromCharCode(byte & 0x7f)).join("");
  }
}

async function sha256Hex(content: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", Uint8Array.from(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * A `FileStore` over a map of `"<area>/<relative path>"` → bytes, for application tests. A key's
 * parent paths count as directories. Paths that break the path grammar are `denied`, as
 * `LocalFileStore` treats them.
 */
export class InMemoryFileStore implements FileStore {
  readonly #files = new Map<string, Uint8Array>();
  readonly #blockUntilAbort: boolean;

  constructor(files: Readonly<Record<string, Uint8Array>> = {}, options: InMemoryFileStoreOptions = {}) {
    for (const [key, value] of Object.entries(files)) this.#files.set(key, Uint8Array.from(value));
    this.#blockUntilAbort = options.blockUntilAbort ?? false;
  }

  /** Adds or replaces a file. */
  put(area: FileArea, relativePath: string, content: Uint8Array): void {
    this.#files.set(`${area}/${relativePath}`, Uint8Array.from(content));
  }

  /** Deletes a file, if it is there. */
  delete(area: FileArea, relativePath: string): void {
    this.#files.delete(`${area}/${relativePath}`);
  }

  /** Whether a file is there. */
  has(area: FileArea, relativePath: string): boolean {
    return this.#files.has(`${area}/${relativePath}`);
  }

  /** The relative paths of an area's files, sorted. */
  list(area: FileArea): string[] {
    const prefix = `${area}/`;
    return [...this.#files.keys()]
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length))
      .sort();
  }

  /** The research R6 summary, computed over the whole content at once (it is in memory anyway). */
  async summarize(
    location: FileLocation,
    options: SummarizeOptions,
    signal: AbortSignal,
  ): Promise<FileSummary> {
    if (signal.aborted) throw signal.reason;
    if (this.#blockUntilAbort) return untilAborted(signal);
    const content = this.#lookup(location);
    const text = decode(content, options.encoding);
    const lines = new LineTally();
    lines.push(text);
    const preview = new PreviewCollector(options.previewChars);
    preview.push(text);
    const sha256 = await sha256Hex(content);
    if (signal.aborted) throw signal.reason;
    return { sizeBytes: content.byteLength, lineCount: lines.count(), sha256, preview: preview.value };
  }

  async readBytes(
    location: FileLocation,
    options: ReadBytesOptions,
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    if (signal.aborted) throw signal.reason;
    if (this.#blockUntilAbort) return untilAborted(signal);
    const content = this.#lookup(location);
    if (content.byteLength > options.maxBytes) throw new FileStoreError("too_large");
    return Uint8Array.from(content);
  }

  #lookup({ area, relativePath }: FileLocation): Uint8Array {
    if (pathProblem(relativePath) !== null) throw new FileStoreError("denied");
    const content = this.#files.get(`${area}/${relativePath}`);
    if (content === undefined) throw new FileStoreError("not_found");
    return content;
  }
}

/** A plain file name: no separator, not `.` or `..`, not empty (U3). */
function isPlainName(name: string): boolean {
  return name !== "" && name !== "." && name !== ".." && !/[/\\\0]/.test(name);
}

/**
 * The `UploadStore` over an `InMemoryFileStore`'s upload area (U1): temp files live in their own
 * map, as multer's `.incoming` directory would hold them.
 */
export class InMemoryUploadStore implements UploadStore {
  readonly #incoming = new Map<string, Uint8Array>();
  #nextTemp = 1;
  /** Make the next `commit` reject (e.g. a full disk). */
  failNextCommit: Error | undefined;

  constructor(readonly files: InMemoryFileStore) {}

  /** Stages a temp file, as multer would, and returns its id. */
  addTemp(content: Uint8Array, tempId = `tmp-${this.#nextTemp++}`): string {
    this.#incoming.set(tempId, Uint8Array.from(content));
    return tempId;
  }

  hasTemp(tempId: string): boolean {
    return this.#incoming.has(tempId);
  }

  /** The ids of the temp files still staged, sorted. */
  temps(): string[] {
    return [...this.#incoming.keys()].sort();
  }

  async commit(tempId: string, ref: string): Promise<{ readonly sha256: string }> {
    if (!isPlainName(tempId)) throw new Error("invalid temp file name");
    if (!isFileRef(ref)) throw new Error("invalid file reference");
    const failure = this.failNextCommit;
    this.failNextCommit = undefined;
    if (failure !== undefined) throw failure;
    const content = this.#incoming.get(tempId);
    if (content === undefined) throw new Error("temp file not found");
    const sha256 = await sha256Hex(content);
    this.files.put("uploads", ref, content);
    this.#incoming.delete(tempId);
    return { sha256 };
  }

  discard(tempIds: readonly string[]): Promise<void> {
    for (const tempId of tempIds) this.#incoming.delete(tempId);
    return Promise.resolve();
  }

  remove(refs: readonly string[]): Promise<void> {
    for (const ref of refs) if (isFileRef(ref)) this.files.delete("uploads", ref);
    return Promise.resolve();
  }
}
