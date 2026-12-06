import { TaskPayload } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { FileStoreError, type FileStore } from "../ports/file-store.js";
import { FakeClock } from "../testing/fake-clock.js";
import { InMemoryFileStore } from "../testing/in-memory-file-store.js";
import { InMemoryImportedRecords } from "../testing/in-memory-imported-records.js";
import { InMemoryUploadedFiles } from "../testing/in-memory-uploaded-files.js";
import { ScriptedImportParser } from "../testing/scripted-import-parser.js";
import { describeTaskExecutorContract } from "../testing/task-executor.contract.js";
import { FileImportExecutor } from "./file-import-executor.js";

// 004 T075: FileImportExecutor meets the 003 executor obligations. Failing variants: an empty
// read area (every file FILE_NOT_FOUND: permanent) and a read area that answers `io` (EXECUTOR_ERROR
// per file: retryable). Slow: a store whose reads wait for the abort.

const CONTENT = '[{"id":1}]';

const ioFaults: FileStore = {
  summarize: () => Promise.reject(new FileStoreError("io")),
  readBytes: () => Promise.reject(new FileStoreError("io")),
};

const executorOver = (files: FileStore) =>
  new FileImportExecutor(
    {
      files,
      uploads: new InMemoryUploadedFiles(),
      parser: new ScriptedImportParser().on(CONTENT, [{ id: 1 }]),
      records: new InMemoryImportedRecords(),
      clock: new FakeClock(),
    },
    { maxFileBytes: 1024 },
  );

describeTaskExecutorContract({ describe, it, expect }, "FileImportExecutor", {
  make: () => executorOver(new InMemoryFileStore({ "files/orders.json": new TextEncoder().encode(CONTENT) })),
  payload: () => TaskPayload.of("FILE_IMPORT", { files: [{ path: "orders.json" }] }, { maxImportFiles: 20 }),
  makeFailing: (kind) => executorOver(kind === "permanent" ? new InMemoryFileStore() : ioFaults),
  makeSlow: () => executorOver(new InMemoryFileStore({}, { blockUntilAbort: true })),
});
