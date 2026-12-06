/** DI token for the upload limits the exception filter names in its messages (004 research R12). */
export const UPLOAD_LIMITS = Symbol("UPLOAD_LIMITS");

export interface UploadLimits {
  /** `MAX_IMPORT_FILES`. */
  readonly maxFiles: number;
  /** `MAX_UPLOAD_MB` in bytes. */
  readonly maxBytes: number;
}
