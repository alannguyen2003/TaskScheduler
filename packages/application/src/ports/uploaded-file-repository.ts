/** One uploaded file's row (data-model §3.1). Immutable: there is no update path (FR-017). */
export interface UploadedFileRecord {
  /** `upl_` + 32 lowercase hex: also the stored file's name in the upload area. */
  readonly fileRef: string;
  /** Normalised by the use case: no control characters, NFC, at most 255 characters. */
  readonly originalName: string;
  readonly sizeBytes: number;
  /** The canonical type for the extension, not the declared one. */
  readonly mimeType: string;
  /** Lower-case hex SHA-256 of the stored bytes. */
  readonly sha256: string;
  readonly uploadedAt: Date;
}

/** specs/004-task-handlers/contracts/ports.md#uploadedfilerepository. */
export interface UploadedFileRepository {
  /** All or nothing: a duplicate reference (stored or in the batch) rejects and writes no row. */
  insertMany(files: readonly UploadedFileRecord[]): Promise<void>;
  /** The row for `fileRef`, or `null` when no upload has that reference. */
  findByRef(fileRef: string): Promise<UploadedFileRecord | null>;
}

export const UPLOADED_FILE_REPOSITORY = Symbol("UPLOADED_FILE_REPOSITORY");
