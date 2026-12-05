// 003 T038 — StubTaskExecutor meets the TaskExecutor contract for every task type (Constitution V).
import { TASK_TYPES, TaskPayload } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { SAMPLE_PAYLOADS } from "../testing/schedule-builders.js";
import { describeTaskExecutorContract } from "../testing/task-executor.contract.js";
import { StubTaskExecutor } from "./stub-task-executor.js";

for (const type of TASK_TYPES) {
  describeTaskExecutorContract({ describe, it, expect }, `StubTaskExecutor (${type})`, {
    make: () => new StubTaskExecutor(type),
    payload: () => TaskPayload.of(type, SAMPLE_PAYLOADS[type], { maxImportFiles: 20 }),
  });
}
