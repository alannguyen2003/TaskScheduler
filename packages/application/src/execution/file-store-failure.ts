import { TaskErrors, type TaskError, type TaskType } from "@sta/domain";
import type { FileStoreError } from "../ports/file-store.js";

/**
 * The catalogue error for a `FileStore` failure (research R3). `ref` is the path or upload
 * reference as the payload gave it; `maxBytes` is the limit that applied, if any. `io` is an
 * operational fault: a retryable `EXECUTOR_ERROR`.
 */
export function fileStoreFailure(
  type: TaskType,
  error: FileStoreError,
  ref: string,
  maxBytes?: number,
): TaskError {
  switch (error.reason) {
    case "not_found":
      return TaskErrors.fileNotFound(ref);
    case "denied":
      return TaskErrors.fileAccessDenied(ref);
    case "too_large":
      return maxBytes === undefined
        ? TaskErrors.unexpected(type, "too_large")
        : TaskErrors.fileTooLarge(ref, maxBytes);
    case "io":
      return TaskErrors.unexpected(type, "io");
  }
}
