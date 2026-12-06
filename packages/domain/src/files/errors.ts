import { DomainError } from "../errors/domain-error.js";

// Upload intake errors (data-model §1.6). Details name the file by its position, `files[i]`,
// never by its original name.

const MB = 1024 * 1024;

/** No files, or more than the maximum. */
export class InvalidUploadError extends DomainError {
  readonly code = "VALIDATION_ERROR";

  constructor(maxFiles: number) {
    super("Request validation failed", {
      details: [{ path: "files", message: `must have 1 to ${maxFiles} files` }],
    });
  }
}

export type UnsupportedFileTypeProblem = "extension" | "declared type";

const UNSUPPORTED_MESSAGES: Readonly<Record<UnsupportedFileTypeProblem, string>> = {
  extension: "extension must be one of .csv, .json, .txt",
  "declared type": "declared type does not match the extension",
};

/** An extension outside the allowed list, or a declared type that contradicts it. */
export class UnsupportedFileTypeError extends DomainError {
  readonly code = "UNSUPPORTED_FILE_TYPE";

  constructor(index: number, problem: UnsupportedFileTypeProblem) {
    super("Unsupported file type", {
      details: [{ path: `files[${index}]`, message: UNSUPPORTED_MESSAGES[problem] }],
    });
  }
}

/** A file over `MAX_UPLOAD_MB`: a backstop for the multipart limit. */
export class UploadTooLargeError extends DomainError {
  readonly code = "PAYLOAD_TOO_LARGE";

  constructor(index: number, maxBytes: number) {
    const mb = Math.round((maxBytes / MB) * 100) / 100;
    super("Upload too large", {
      details: [{ path: `files[${index}]`, message: `must be at most ${mb} MB` }],
    });
  }
}
