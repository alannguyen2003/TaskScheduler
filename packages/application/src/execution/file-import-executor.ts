import {
  fileImportView,
  importOutcome,
  resolveImportFormat,
  TaskError,
  TaskErrors,
  type ImportFileEntry,
  type ImportFileOutcome,
  type ImportFormat,
  type JsonObject,
  type JsonValue,
  type TaskPayload,
} from "@sta/domain";
import type { Clock } from "../ports/clock.js";
import { FileStoreError, type FileLocation, type FileStore } from "../ports/file-store.js";
import { ImportParseError, type ImportParser } from "../ports/import-parser.js";
import type { ImportedRecordRepository, ImportedRow } from "../ports/imported-record-repository.js";
import type { ExecutionContext, TaskExecutor } from "../ports/task-executor.js";
import type { UploadedFileRepository } from "../ports/uploaded-file-repository.js";
import { fileStoreFailure } from "./file-store-failure.js";
import { runTask, unexpectedFailure } from "./run-task.js";

export interface FileImportExecutorDeps {
  readonly files: FileStore;
  readonly uploads: UploadedFileRepository;
  readonly parser: ImportParser;
  readonly records: ImportedRecordRepository;
  readonly clock: Clock;
}

export interface FileImportExecutorOptions {
  /** `MAX_UPLOAD_MB` in bytes: the most a file is read into memory (path entries included). */
  readonly maxFileBytes: number;
}

/** Bytes looked at when `auto` has no extension to go by (the first non-blank character decides). */
const SNIFF_BYTES = 64;
const sniffDecoder = new TextDecoder();

type FileResult =
  | { readonly outcome: ImportFileOutcome & { status: "imported" }; readonly rows: readonly JsonObject[] }
  | { readonly outcome: ImportFileOutcome & { status: "failed" } };

/**
 * FILE_IMPORT (US4, FR-018–FR-024, research R8, R9): parses each file in payload order, on its
 * own, then stores the rows of every imported file in one `replaceForAttempt`, or none if every
 * file failed. The signal is checked between files and passed to every port call.
 */
export class FileImportExecutor implements TaskExecutor {
  readonly type = "FILE_IMPORT" as const;

  constructor(
    private readonly deps: FileImportExecutorDeps,
    private readonly options: FileImportExecutorOptions,
  ) {}

  execute(payload: TaskPayload, ctx: ExecutionContext): Promise<JsonValue> {
    let failedFiles = 0;
    return runTask(
      this.type,
      ctx,
      this.deps.clock,
      async () => {
        const view = fileImportView(payload);
        const results: FileResult[] = [];
        for (const entry of view.files) {
          ctx.signal.throwIfAborted();
          results.push(await this.#importOne(entry, view.format, ctx.signal));
        }
        failedFiles = results.filter((result) => result.outcome.status === "failed").length;
        const outcome = importOutcome(results.map((result) => result.outcome));
        if (outcome.kind === "failure") throw outcome.error;

        const dataset = view.dataset ?? null;
        const rows: ImportedRow[] = results.flatMap((result) =>
          "rows" in result
            ? result.rows.map((data, index) => ({
                sourceFile: result.outcome.ref,
                rowNumber: index + 1,
                dataset,
                data,
              }))
            : [],
        );
        const stored = await this.deps.records.replaceForAttempt(
          { runId: ctx.runId, attempt: ctx.attempt, rows },
          ctx.signal,
        );
        const { total, succeeded, failed, rowsImported } = outcome.result;
        return {
          // JSON by construction (numbers, strings and arrays of them); interfaces have no index
          // signature, so TypeScript cannot see it.
          result: outcome.result as unknown as JsonValue,
          fields: { total, succeeded, failed, rowsImported, stored },
        };
      },
      () => ({ failedFiles }),
    );
  }

  /** One file's outcome; only an abort escapes (it ends the attempt). */
  async #importOne(entry: ImportFileEntry, format: ImportFormat, signal: AbortSignal): Promise<FileResult> {
    const ref = entry.kind === "upload" ? entry.fileRef : entry.path;
    try {
      const { location, name } = await this.#locate(entry);
      const bytes = await this.#read(location, ref, signal);
      const sniffed = sniffDecoder.decode(bytes.subarray(0, SNIFF_BYTES));
      const resolved = resolveImportFormat(format, name, sniffed);
      const rows = await this.deps.parser.parse(bytes, resolved, signal);
      return { outcome: { ref, status: "imported", rows: rows.length }, rows };
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      return { outcome: { ref, status: "failed", error: this.#classify(error, ref) } };
    }
  }

  async #locate(entry: ImportFileEntry): Promise<{ location: FileLocation; name: string }> {
    if (entry.kind === "path")
      return { location: { area: "files", relativePath: entry.path }, name: entry.path };
    const upload = await this.deps.uploads.findByRef(entry.fileRef);
    if (upload === null) throw TaskErrors.fileNotFound(entry.fileRef);
    return { location: { area: "uploads", relativePath: entry.fileRef }, name: upload.originalName };
  }

  async #read(location: FileLocation, ref: string, signal: AbortSignal): Promise<Uint8Array> {
    try {
      return await this.deps.files.readBytes(location, { maxBytes: this.options.maxFileBytes }, signal);
    } catch (error) {
      if (error instanceof FileStoreError)
        throw fileStoreFailure(this.type, error, ref, this.options.maxFileBytes);
      throw error;
    }
  }

  #classify(error: unknown, ref: string): TaskError {
    if (error instanceof TaskError) return error;
    if (error instanceof ImportParseError) return TaskErrors.parseError(ref, error.row, error.reason);
    return unexpectedFailure(this.type, error);
  }
}
