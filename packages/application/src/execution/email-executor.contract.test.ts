import { TaskPayload } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.js";
import { RecordingMailer } from "../testing/recording-mailer.js";
import { describeTaskExecutorContract } from "../testing/task-executor.contract.js";
import { EmailExecutor } from "./email-executor.js";

// 004 T051: EmailExecutor meets the 003 executor obligations, through the recording mailer's
// modes: temporary → MAIL_SEND_FAILED (retryable), permanent → MAIL_REJECTED, block → slow.

const executorWith = (mode: ConstructorParameters<typeof RecordingMailer>[0]) =>
  new EmailExecutor(new RecordingMailer(mode), new FakeClock());

describeTaskExecutorContract({ describe, it, expect }, "EmailExecutor", {
  make: () => executorWith({ mode: "accept" }),
  payload: () =>
    TaskPayload.of(
      "EMAIL",
      { to: ["a@example.test"], subject: "Contract", body: "<p>hi</p>", isHtml: true },
      { maxImportFiles: 20 },
    ),
  makeFailing: (kind) =>
    executorWith({ mode: kind === "retryable" ? "fail-temporary" : "refuse-all-permanent" }),
  makeSlow: () => executorWith({ mode: "block" }),
});
