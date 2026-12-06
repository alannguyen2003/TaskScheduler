import { TaskError, TaskPayload } from "@sta/domain";
import { describe, expect, it } from "vitest";
import type { Mailer } from "../ports/mailer.js";
import type { ExecutionContext } from "../ports/task-executor.js";
import { FakeClock } from "../testing/fake-clock.js";
import { InMemoryLogger } from "../testing/in-memory-logger.js";
import { RecordingMailer, type RecordingMailerMode } from "../testing/recording-mailer.js";
import { EmailExecutor } from "./email-executor.js";

// 004 T051: EMAIL (US3, FR-029–FR-033, research R11).

const MARKER = "S3CRET-MAIL";
const RUN_ID = "0193a3f2-0000-7000-8000-000000000003";

function payload(value: Partial<Record<string, unknown>> = {}): TaskPayload {
  return TaskPayload.of(
    "EMAIL",
    {
      to: [`a.${MARKER.toLowerCase()}@example.test`, "b@example.test"],
      cc: ["c@example.test"],
      subject: `Subject ${MARKER}`,
      body: `<p>Body ${MARKER}</p>`,
      isHtml: true,
      ...value,
    },
    { maxImportFiles: 20 },
  );
}

function setup(mailer: Mailer = new RecordingMailer(), attempt = 1) {
  const logger = new InMemoryLogger();
  const ctx: ExecutionContext = { signal: new AbortController().signal, runId: RUN_ID, attempt, logger };
  return { executor: new EmailExecutor(mailer, new FakeClock()), logger, ctx };
}

function mailerIn(mode: RecordingMailerMode): RecordingMailer {
  return new RecordingMailer({ mode });
}

async function failureOf(promise: Promise<unknown>): Promise<TaskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(TaskError);
    return error as TaskError;
  }
  throw new Error("expected the execution to fail");
}

describe("EmailExecutor", () => {
  it("is the EMAIL executor", () => {
    expect(setup().executor.type).toBe("EMAIL");
  });

  it("FR-029: sends to, cc, bcc, the subject and an HTML body", async () => {
    const mailer = new RecordingMailer();
    const { executor, ctx } = setup(mailer);

    await executor.execute(payload({ bcc: ["hidden@example.test"] }), ctx);

    expect(mailer.calls).toHaveLength(1);
    expect(mailer.calls[0]).toMatchObject({
      to: [`a.${MARKER.toLowerCase()}@example.test`, "b@example.test"],
      cc: ["c@example.test"],
      bcc: ["hidden@example.test"],
      subject: `Subject ${MARKER}`,
      body: `<p>Body ${MARKER}</p>`,
      isHtml: true,
    });
  });

  it("FR-029: a plain-text body is sent as text, with cc and bcc defaulting to none", async () => {
    const mailer = new RecordingMailer();
    const { executor, ctx } = setup(mailer);

    await executor.execute(
      TaskPayload.of(
        "EMAIL",
        { to: ["a@example.test"], subject: "s", body: "plain" },
        { maxImportFiles: 20 },
      ),
      ctx,
    );

    expect(mailer.calls[0]).toMatchObject({
      to: ["a@example.test"],
      cc: [],
      bcc: [],
      body: "plain",
      isHtml: false,
    });
  });

  it("FR-033: the X-Run-Id header is the run id, the same on every attempt", async () => {
    const mailer = new RecordingMailer();

    await setup(mailer, 1).executor.execute(payload(), setup(mailer, 1).ctx);
    await setup(mailer, 2).executor.execute(payload(), setup(mailer, 2).ctx);

    expect(mailer.calls.map((mail) => mail.headers)).toEqual([
      { "X-Run-Id": RUN_ID },
      { "X-Run-Id": RUN_ID },
    ]);
  });

  it("FR-030: returns { messageId, accepted, rejected }", async () => {
    const { executor, ctx } = setup();

    const result = await executor.execute(payload(), ctx);

    expect(result).toEqual({
      messageId: "<recording-1@local.test>",
      accepted: [`a.${MARKER.toLowerCase()}@example.test`, "b@example.test", "c@example.test"],
      rejected: [],
    });
  });

  it("FR-031: a partial refusal is a success, listing the refused addresses", async () => {
    const { executor, ctx } = setup(mailerIn("refuse-some"));

    const result = await executor.execute(payload({ cc: ["no@refused.test"] }), ctx);

    expect(result).toMatchObject({ rejected: ["no@refused.test"] });
    expect((result as { accepted: string[] }).accepted).toHaveLength(2);
  });

  it("a temporary failure → MAIL_SEND_FAILED, retryable", async () => {
    const { executor, ctx } = setup(mailerIn("fail-temporary"));

    const error = await failureOf(executor.execute(payload(), ctx));

    expect({ code: error.code, retryable: error.retryable, message: error.message }).toEqual({
      code: "MAIL_SEND_FAILED",
      retryable: true,
      message: "Mail could not be sent: connection refused",
    });
  });

  it("a permanent failure → MAIL_REJECTED, not retryable", async () => {
    const { executor, ctx } = setup(mailerIn("refuse-all-permanent"));

    const error = await failureOf(executor.execute(payload(), ctx));

    expect({ code: error.code, retryable: error.retryable, message: error.message }).toEqual({
      code: "MAIL_REJECTED",
      retryable: false,
      message: "Mail was rejected: all recipients refused (5xx)",
    });
  });

  it("an unexpected error → EXECUTOR_ERROR naming its code, never its message", async () => {
    const leaky: Mailer = {
      send: () =>
        Promise.reject(
          Object.assign(new Error(`535 auth failed for a.${MARKER}@example.test`), { code: "EAUTH" }),
        ),
    };
    const { executor, ctx } = setup(leaky);

    const error = await failureOf(executor.execute(payload(), ctx));

    expect({ code: error.code, retryable: error.retryable, message: error.message }).toEqual({
      code: "EXECUTOR_ERROR",
      retryable: true,
      message: "EMAIL failed unexpectedly (EAUTH)",
    });
  });

  it("SC-007: addresses, subject and body never reach logs or error messages", async () => {
    const results: unknown[] = [];
    const logs: unknown[] = [];
    for (const mode of ["accept", "refuse-some", "fail-temporary", "refuse-all-permanent"] as const) {
      const { executor, ctx, logger } = setup(mailerIn(mode));
      try {
        await executor.execute(payload({ bcc: ["no@refused.test"] }), ctx);
      } catch (error) {
        results.push((error as Error).message);
      }
      logs.push(logger.entries);
    }

    const text = JSON.stringify({ results, logs });
    expect(text).not.toContain(MARKER);
    expect(text.toLowerCase()).not.toContain(MARKER.toLowerCase());
    expect(text).not.toContain("@");
  });

  it("logs one task.completed record with acceptedCount and rejectedCount", async () => {
    const { executor, ctx, logger } = setup(mailerIn("refuse-some"));

    await executor.execute(payload({ bcc: ["no@refused.test"] }), ctx);

    expect(logger.entries.map((entry) => entry.event)).toEqual(["task.completed"]);
    expect(logger.entries[0]?.fields).toEqual({
      type: "EMAIL",
      durationMs: 0,
      acceptedCount: 3,
      rejectedCount: 1,
    });
  });

  it("logs one task.failed record on a classified failure", async () => {
    const { executor, ctx, logger } = setup(mailerIn("fail-temporary"));

    await failureOf(executor.execute(payload(), ctx));

    expect(logger.entries.map((entry) => entry.event)).toEqual(["task.failed"]);
    expect(logger.entries[0]?.fields).toMatchObject({
      type: "EMAIL",
      errorCode: "MAIL_SEND_FAILED",
      retryable: true,
    });
  });

  it("X4: aborting a blocked send rejects with the signal's reason", async () => {
    const { executor, ctx } = setup(mailerIn("block"));
    const controller = new AbortController();
    const reason = new Error("deadline");
    const running = executor.execute(payload(), { ...ctx, signal: controller.signal });

    controller.abort(reason);

    await expect(running).rejects.toBe(reason);
  });
});
