import { emailView, TaskErrors, type JsonValue, type TaskPayload } from "@sta/domain";
import type { Clock } from "../ports/clock.js";
import { MailError, type Mailer } from "../ports/mailer.js";
import type { ExecutionContext, TaskExecutor } from "../ports/task-executor.js";
import { runTask } from "./run-task.js";

/**
 * EMAIL (US3, FR-029–FR-033, research R11): sends one message through the `Mailer` and returns
 * `{ messageId, accepted, rejected }`. A partial refusal is a success. A temporary failure is a
 * retryable `MAIL_SEND_FAILED`, a permanent one `MAIL_REJECTED`. The `X-Run-Id` header is the
 * run id, the same on every attempt, so a duplicate after a lost reply can be recognised (FR-033).
 * Only counts are logged, never addresses, subject or body (SC-007).
 */
export class EmailExecutor implements TaskExecutor {
  readonly type = "EMAIL" as const;

  constructor(
    private readonly mailer: Mailer,
    private readonly clock: Clock,
  ) {}

  execute(payload: TaskPayload, ctx: ExecutionContext): Promise<JsonValue> {
    return runTask(this.type, ctx, this.clock, async () => {
      const message = emailView(payload);
      let receipt;
      try {
        receipt = await this.mailer.send({ ...message, headers: { "X-Run-Id": ctx.runId } }, ctx.signal);
      } catch (error) {
        if (error instanceof MailError)
          throw error.kind === "temporary"
            ? TaskErrors.mailSendFailed(error.reason)
            : TaskErrors.mailRejected(error.reason);
        throw error;
      }
      const { messageId, accepted, rejected } = receipt;
      return {
        result: { messageId, accepted: [...accepted], rejected: [...rejected] },
        fields: { acceptedCount: accepted.length, rejectedCount: rejected.length },
      };
    });
  }
}
