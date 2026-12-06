import { InvalidUploadError, UnsupportedFileTypeError, UploadRules } from "@sta/domain";
import type { Clock } from "../../ports/clock.js";
import type { FileRefGenerator } from "../../ports/file-ref-generator.js";
import type { Logger } from "../../ports/logger.js";
import type { UploadStore } from "../../ports/upload-store.js";
import type { UploadedFileRecord, UploadedFileRepository } from "../../ports/uploaded-file-repository.js";

/** One file multer received, as the controller describes it. */
export interface IncomingUpload {
  /** The temp file's name in `.incoming`. */
  readonly tempId: string;
  readonly originalName: string;
  /** The part's declared `Content-Type` (may be empty). */
  readonly declaredType: string;
  readonly sizeBytes: number;
}

export interface UploadFilesInput {
  readonly files: readonly IncomingUpload[];
}

export interface UploadedFileSummary {
  readonly fileRef: string;
  readonly originalName: string;
  readonly sizeBytes: number;
  /** The canonical type for the extension, not the declared one. */
  readonly mimeType: string;
}

export interface UploadFilesOutput {
  readonly files: UploadedFileSummary[];
}

export interface UploadFilesDeps {
  readonly uploads: UploadStore;
  readonly files: UploadedFileRepository;
  readonly refs: FileRefGenerator;
  readonly clock: Clock;
  readonly logger: Logger;
}

export interface UploadFilesOptions {
  /** `MAX_IMPORT_FILES`. */
  readonly maxFiles: number;
  /** `MAX_UPLOAD_MB` in bytes. */
  readonly maxBytes: number;
}

const MAX_NAME_CHARS = 255;

/** NFC, without control characters: the name the upload rules see. */
function cleanName(name: string): string {
  return name.normalize("NFC").replace(/\p{Cc}/gu, "");
}

/** Stored and echoed only: NFC, no control characters, at most 255 code points (research R12). */
export function normaliseOriginalName(name: string): string {
  return Array.from(cleanName(name)).slice(0, MAX_NAME_CHARS).join("");
}

/**
 * `POST /api/files` (FR-013–FR-016, research R12 steps 1–6): every file is checked before any is
 * stored; then each is committed under a new reference and all rows are inserted in one
 * statement. After `execute` settles, either every file has a row and a committed file, or none
 * does, and no temp file is left (I2).
 */
export class UploadFiles {
  constructor(
    private readonly deps: UploadFilesDeps,
    private readonly options: UploadFilesOptions,
  ) {}

  async execute(input: UploadFilesInput): Promise<UploadFilesOutput> {
    const tempIds = input.files.map((file) => file.tempId);
    const names = input.files.map((file) => normaliseOriginalName(file.originalName));
    // The rules see the whole name, so clipping a long one never hides its extension.
    let mimeTypes: string[];
    try {
      if (input.files.length === 0 || input.files.length > this.options.maxFiles)
        throw new InvalidUploadError(this.options.maxFiles);
      mimeTypes = input.files.map((file, index) =>
        UploadRules.check(
          cleanName(file.originalName),
          file.declaredType,
          file.sizeBytes,
          this.options.maxBytes,
          index,
        ),
      );
    } catch (error) {
      await this.deps.uploads.discard(tempIds);
      const reason =
        error instanceof InvalidUploadError
          ? "count"
          : error instanceof UnsupportedFileTypeError
            ? "type"
            : "size";
      this.deps.logger.info("files.upload_rejected", { reason, count: input.files.length });
      throw error;
    }

    const uploadedAt = this.deps.clock.now();
    const records: UploadedFileRecord[] = [];
    try {
      for (const [index, file] of input.files.entries()) {
        const fileRef = this.deps.refs.next();
        const { sha256 } = await this.deps.uploads.commit(file.tempId, fileRef);
        records.push({
          fileRef,
          originalName: names[index] ?? "",
          sizeBytes: file.sizeBytes,
          mimeType: mimeTypes[index] ?? "",
          sha256,
          uploadedAt,
        });
      }
      await this.deps.files.insertMany(records);
    } catch (error) {
      // Best effort both: committed files leave the area, the remaining temp files are deleted.
      await this.deps.uploads.remove(records.map((record) => record.fileRef));
      await this.deps.uploads.discard(tempIds);
      throw error;
    }

    this.deps.logger.info("files.uploaded", {
      count: records.length,
      totalBytes: records.reduce((sum, record) => sum + record.sizeBytes, 0),
    });
    return {
      files: records.map(({ fileRef, originalName, sizeBytes, mimeType }) => ({
        fileRef,
        originalName,
        sizeBytes,
        mimeType,
      })),
    };
  }
}
