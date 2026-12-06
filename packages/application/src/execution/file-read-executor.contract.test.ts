import { TaskPayload } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { FileStoreError, type FileStore } from "../ports/file-store.js";
import { describeTaskExecutorContract } from "../testing/task-executor.contract.js";
import { FakeClock } from "../testing/fake-clock.js";
import { InMemoryFileStore } from "../testing/in-memory-file-store.js";
import { FileReadExecutor } from "./file-read-executor.js";

// 004 T029: FileReadExecutor meets the 003 executor obligations (X1, X2, X4, X5).

const content = { "files/reports/daily.txt": new TextEncoder().encode("one\ntwo\nthree") };
const ioFailure: FileStore = {
  summarize: () => Promise.reject(new FileStoreError("io")),
  readBytes: () => Promise.reject(new FileStoreError("io")),
};

describeTaskExecutorContract({ describe, it, expect }, "FileReadExecutor", {
  make: () => new FileReadExecutor(new InMemoryFileStore(content), new FakeClock()),
  payload: () => TaskPayload.of("FILE_READ", { path: "reports/daily.txt" }, { maxImportFiles: 20 }),
  makeFailing: (kind) =>
    new FileReadExecutor(kind === "permanent" ? new InMemoryFileStore({}) : ioFailure, new FakeClock()),
  makeSlow: () =>
    new FileReadExecutor(new InMemoryFileStore(content, { blockUntilAbort: true }), new FakeClock()),
});
