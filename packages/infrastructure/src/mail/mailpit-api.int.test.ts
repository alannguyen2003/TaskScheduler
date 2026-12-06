// 004 T047 — the Mailpit spike, kept: pins the Mailpit behaviour the mail tests rely on
// (research R11), using Nodemailer directly so it does not depend on our adapter.
import nodemailer from "nodemailer";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startMailpit, type Mailpit } from "./test-support.js";

let mailpit: Mailpit;

beforeAll(async () => {
  mailpit = await startMailpit({ allowedRecipients: "@allowed[.]test$", chaos: true });
});

afterAll(async () => {
  await mailpit?.stop();
});

beforeEach(async () => {
  await mailpit.setChaos(null);
  await mailpit.clear();
});

function transport() {
  return nodemailer.createTransport({
    host: mailpit.host,
    port: mailpit.smtpPort,
    secure: false,
    pool: false,
  });
}

const base = {
  from: "scheduler@local.test",
  subject: "spike",
  text: "hello",
  headers: { "X-Run-Id": "run-1" },
};

/** The SMTP fields of a Nodemailer error. */
function smtpError(error: unknown) {
  const { code, responseCode, rejectedErrors } = error as {
    code?: string;
    responseCode?: number;
    rejectedErrors?: { responseCode?: number }[];
  };
  return { code, responseCode, rejectedCodes: rejectedErrors?.map((entry) => entry.responseCode) };
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected sendMail to fail");
}

describe("Mailpit, as the mail tests use it", () => {
  it("lists, shows and deletes messages; the Message-ID is Nodemailer's messageId", async () => {
    const info = await transport().sendMail({ ...base, to: ["a@allowed.test"], cc: ["c@allowed.test"] });

    const [listed, ...rest] = await mailpit.messages();
    expect(rest).toHaveLength(0);
    expect(listed).toMatchObject({
      from: "scheduler@local.test",
      to: ["a@allowed.test"],
      cc: ["c@allowed.test"],
    });
    expect(`<${listed!.messageId}>`).toBe(info.messageId);

    const message = await mailpit.message(listed!.id);
    expect(message.text.trim()).toBe("hello");
    expect(message.headers["X-Run-Id"]).toEqual(["run-1"]);

    await mailpit.clear();
    expect(await mailpit.messages()).toEqual([]);
  });

  it("delivers bcc recipients without a Bcc header from the client (Mailpit derives its own)", async () => {
    const info = await transport().sendMail({ ...base, to: ["a@allowed.test"], bcc: ["d@allowed.test"] });

    expect(info.accepted).toEqual(["a@allowed.test", "d@allowed.test"]);
    const [listed] = await mailpit.messages();
    const message = await mailpit.message(listed!.id);
    // Mailpit records envelope-only recipients as Bcc and prepends a Bcc header of its own...
    expect(message.bcc).toEqual(["d@allowed.test"]);
    // ...but the headers the client wrote carry none.
    expect(message.clientHeaders).toContain("x-run-id");
    expect(message.clientHeaders).not.toContain("bcc");
  });

  it("refuses recipients outside MP_SMTP_ALLOWED_RECIPIENTS with 550: partial refusal resolves", async () => {
    const info = await transport().sendMail({ ...base, to: ["a@allowed.test", "x@other.test"] });

    expect(info.accepted).toEqual(["a@allowed.test"]);
    expect(info.rejected).toEqual(["x@other.test"]);
  });

  it("refusing every recipient rejects with EENVELOPE and 5xx for each", async () => {
    const error = await failureOf(transport().sendMail({ ...base, to: ["x@other.test", "y@other.test"] }));

    expect(smtpError(error)).toEqual({ code: "EENVELOPE", responseCode: 550, rejectedCodes: [550, 550] });
  });

  it("Chaos makes every recipient answer 451: EENVELOPE with 4xx", async () => {
    await mailpit.setChaos(451);

    const error = await failureOf(transport().sendMail({ ...base, to: ["a@allowed.test"] }));

    expect(smtpError(error)).toEqual({ code: "EENVELOPE", responseCode: 451, rejectedCodes: [451] });
    expect(await mailpit.messages()).toEqual([]);
  });
});
