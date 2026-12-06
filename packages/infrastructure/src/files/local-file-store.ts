import { createHash } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import {
  FileStoreError,
  type FileArea,
  type FileLocation,
  type FileStore,
  type FileSummary,
  type ReadBytesOptions,
  type SummarizeOptions,
} from "@sta/application";
import { LineTally, PreviewCollector } from "@sta/domain";
import { fileStoreErrorOf, openRegularFile, Sandbox } from "./sandbox.js";

/** One chunk in memory at a time (research R6). */
const CHUNK_BYTES = 64 * 1024;

export interface LocalFileStoreOptions {
  /** `FILES_BASE_DIR`: the read area. */
  readonly filesDir: string;
  /** `UPLOADS_DIR`: the upload area. */
  readonly uploadsDir: string;
}

/** The `FileStore` over the local file system, one sandbox per area (research R5). */
export class LocalFileStore implements FileStore {
  readonly #areas: Readonly<Record<FileArea, Sandbox>>;

  constructor(options: LocalFileStoreOptions) {
    this.#areas = { files: new Sandbox(options.filesDir), uploads: new Sandbox(options.uploadsDir) };
  }

  /**
   * One streaming pass (research R6): SHA-256 over the raw bytes, and Node's own decoder for the
   * line count and the preview, so memory use is one chunk plus the preview.
   */
  async summarize(
    location: FileLocation,
    options: SummarizeOptions,
    signal: AbortSignal,
  ): Promise<FileSummary> {
    signal.throwIfAborted();
    const real = await this.#areas[location.area].resolveInside(location.relativePath);
    signal.throwIfAborted();
    const { handle } = await openRegularFile(real);
    const hash = createHash("sha256");
    const decoder = new StringDecoder(options.encoding);
    const lines = new LineTally();
    const preview = new PreviewCollector(options.previewChars);
    const take = (text: string): void => {
      lines.push(text);
      preview.push(text);
    };
    let sizeBytes = 0;
    try {
      const stream = handle.createReadStream({ highWaterMark: CHUNK_BYTES, autoClose: false, signal });
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        sizeBytes += chunk.byteLength;
        hash.update(chunk);
        take(decoder.write(chunk));
      }
      take(decoder.end());
      return { sizeBytes, lineCount: lines.count(), sha256: hash.digest("hex"), preview: preview.value };
    } catch (error) {
      // F4: the signal's own reason, not Node's AbortError.
      if (signal.aborted) throw signal.reason;
      throw fileStoreErrorOf(error);
    } finally {
      await handle.close();
    }
  }

  async readBytes(
    location: FileLocation,
    options: ReadBytesOptions,
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    signal.throwIfAborted();
    const real = await this.#areas[location.area].resolveInside(location.relativePath);
    signal.throwIfAborted();
    const { handle } = await openRegularFile(real, { maxBytes: options.maxBytes });
    try {
      const content = await handle.readFile({ signal });
      // The file grew after the size check: still refuse it.
      if (content.byteLength > options.maxBytes) throw new FileStoreError("too_large");
      return new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
    } catch (error) {
      // F4: the signal's own reason, not Node's AbortError.
      if (signal.aborted) throw signal.reason;
      throw fileStoreErrorOf(error);
    } finally {
      await handle.close();
    }
  }
}
