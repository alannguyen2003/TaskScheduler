import { fileReadView, mediaTypeFor, type JsonValue, type TaskPayload } from "@sta/domain";
import type { Clock } from "../ports/clock.js";
import { FileStoreError, type FileStore, type FileSummary } from "../ports/file-store.js";
import type { ExecutionContext, TaskExecutor } from "../ports/task-executor.js";
import { fileStoreFailure } from "./file-store-failure.js";
import { runTask } from "./run-task.js";

/**
 * FILE_READ (US1, FR-011): one streaming pass over a file of the read area, giving
 * `{ path, sizeBytes, mimeType, lineCount, sha256, preview }` (contracts/task-results.md).
 * `path` is the payload's, as given; `mimeType` comes from its extension only.
 */
export class FileReadExecutor implements TaskExecutor {
  readonly type = "FILE_READ" as const;

  constructor(
    private readonly files: FileStore,
    private readonly clock: Clock,
  ) {}

  execute(payload: TaskPayload, ctx: ExecutionContext): Promise<JsonValue> {
    return runTask(this.type, ctx, this.clock, async () => {
      const { path, encoding, previewChars } = fileReadView(payload);
      let summary: FileSummary;
      try {
        summary = await this.files.summarize(
          { area: "files", relativePath: path },
          { encoding, previewChars },
          ctx.signal,
        );
      } catch (error) {
        if (error instanceof FileStoreError) throw fileStoreFailure(this.type, error, path);
        throw error;
      }
      const { sizeBytes, lineCount, sha256, preview } = summary;
      return {
        result: { path, sizeBytes, mimeType: mediaTypeFor(path), lineCount, sha256, preview },
        fields: { sizeBytes, lineCount },
      };
    });
  }
}
