// 003 T038 — ScriptedExecutor meets the TaskExecutor contract in its succeed, failRetryable,
// failPermanent and hang modes. hangIgnoringSignal breaks X4 on purpose and is excluded.
import { TaskPayload } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { SAMPLE_PAYLOADS } from "./schedule-builders.js";
import { Script, ScriptedExecutor } from "./scripted-executor.js";
import { describeTaskExecutorContract } from "./task-executor.contract.js";

describeTaskExecutorContract({ describe, it, expect }, "ScriptedExecutor", {
  make: () => new ScriptedExecutor("EMAIL"),
  payload: () => TaskPayload.of("EMAIL", SAMPLE_PAYLOADS.EMAIL, { maxImportFiles: 20 }),
  makeFailing: (kind) =>
    new ScriptedExecutor("EMAIL", kind === "retryable" ? Script.failRetryable() : Script.failPermanent()),
  makeSlow: () => new ScriptedExecutor("EMAIL", Script.hang()),
});
