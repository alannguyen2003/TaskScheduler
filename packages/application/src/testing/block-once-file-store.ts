import type {
  FileLocation,
  FileStore,
  FileSummary,
  ReadBytesOptions,
  SummarizeOptions,
} from "../ports/file-store.js";

/** Settles only when `signal` aborts, rejecting with its reason. */
async function untilAborted(signal: AbortSignal): Promise<never> {
  await new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
  throw signal.reason;
}

const sameLocation = (a: FileLocation, b: FileLocation): boolean =>
  a.area === b.area && a.relativePath === b.relativePath;

/**
 * A `FileStore` that delegates every call to `inner`, except the **first** `readBytes` of
 * `blockOn`: that one never reads and settles only when its signal aborts. Later reads of the
 * same file go through. FILE_IMPORT's retry test (004 T083) uses it to make attempt 1 time out
 * after it parsed the earlier files, and attempt 2 succeed.
 */
export class BlockOnceFileStore implements FileStore {
  #blocked = false;

  constructor(
    private readonly inner: FileStore,
    private readonly blockOn: FileLocation,
  ) {}

  /** Whether the blocking read has happened. */
  get hasBlocked(): boolean {
    return this.#blocked;
  }

  summarize(location: FileLocation, options: SummarizeOptions, signal: AbortSignal): Promise<FileSummary> {
    return this.inner.summarize(location, options, signal);
  }

  readBytes(location: FileLocation, options: ReadBytesOptions, signal: AbortSignal): Promise<Uint8Array> {
    if (!this.#blocked && sameLocation(location, this.blockOn)) {
      this.#blocked = true;
      return untilAborted(signal);
    }
    return this.inner.readBytes(location, options, signal);
  }
}
