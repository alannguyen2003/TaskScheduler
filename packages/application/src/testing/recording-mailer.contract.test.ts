import { describe, expect, it } from "vitest";
import { describeMailerContract } from "./mailer.contract.js";
import { RecordingMailer } from "./recording-mailer.js";

let current = new RecordingMailer({ mode: "refuse-some" });

describeMailerContract({ describe, it, expect }, "RecordingMailer", {
  make: () => current,
  makeBlocking: () => new RecordingMailer({ mode: "block" }),
  accepted: ["a@allowed.test", "b@allowed.test", "c@allowed.test"],
  refused: ["x@refused.test", "y@refused.test"],
  from: "scheduler@local.test",
  reset: () => {
    current = new RecordingMailer({ mode: "refuse-some" });
    return Promise.resolve();
  },
  delivered: () =>
    Promise.resolve(current.delivered.map((entry) => ({ from: entry.from, subject: entry.mail.subject }))),
});
