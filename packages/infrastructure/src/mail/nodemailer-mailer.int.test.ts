// 004 T052: NodemailerMailer against a real SMTP server, Mailpit (FR-040, research R11).
import { createServer, type Server, type Socket } from "node:net";
import { MailError, type OutgoingMail } from "@sta/application";
import { describeMailerContract } from "@sta/application/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NodemailerMailer } from "./nodemailer-mailer.js";
import { startMailpit, unusedPort, type Mailpit } from "./test-support.js";

const FROM = "scheduler@local.test";
const RUN_ID = "0193a3f2-0000-7000-8000-0000000000e1";

let mailpit: Mailpit;
/** Accepts connections and never answers: an SMTP server that hangs before its greeting. */
let silent: Server;
let silentPort: number;
const sockets = new Set<Socket>();

beforeAll(async () => {
  mailpit = await startMailpit({ allowedRecipients: "@allowed[.]test$", chaos: true });
  silent = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  const address = silent.address();
  silentPort = typeof address === "object" && address ? address.port : 0;
});

afterAll(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => silent?.close(resolve));
  await mailpit?.stop();
});

const mailer = () => new NodemailerMailer({ host: mailpit.host, port: mailpit.smtpPort, from: FROM });
const hanging = () => new NodemailerMailer({ host: "127.0.0.1", port: silentPort, from: FROM });

describeMailerContract({ describe, it, expect }, "NodemailerMailer (Mailpit)", {
  make: mailer,
  makeBlocking: hanging,
  accepted: ["a@allowed.test", "b@allowed.test", "c@allowed.test"],
  refused: ["x@refused.test", "y@refused.test"],
  from: FROM,
  reset: async () => {
    await mailpit.setChaos(null);
    await mailpit.clear();
  },
  delivered: async () => (await mailpit.messages()).reverse(),
});

function mail(extra: Partial<OutgoingMail> = {}): OutgoingMail {
  return {
    to: ["a@allowed.test"],
    cc: [],
    bcc: [],
    subject: "Weekly report",
    body: "<p>Hello <b>team</b></p>",
    isHtml: true,
    headers: { "X-Run-Id": RUN_ID },
    ...extra,
  };
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the send to fail");
}

/** Whether `promise` settles before `ms` elapse. */
function within(promise: Promise<unknown>, ms: number): Promise<"settled" | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), ms)));
  const settled = promise.then(
    () => "settled" as const,
    () => "settled" as const,
  );
  return Promise.race([settled, late]).finally(() => clearTimeout(timer));
}

const signal = () => new AbortController().signal;

describe("NodemailerMailer against Mailpit", () => {
  beforeEach(async () => {
    await mailpit.setChaos(null);
    await mailpit.clear();
  });

  it("delivers one message: subject, X-Run-Id and from = SMTP_FROM, read back through the API", async () => {
    const receipt = await mailer().send(mail(), signal());

    const [listed, ...rest] = await mailpit.messages();
    expect(rest).toHaveLength(0);
    expect(`<${listed?.messageId}>`).toBe(receipt.messageId);
    const message = await mailpit.message(listed?.id ?? "");
    expect(message).toMatchObject({ from: FROM, to: ["a@allowed.test"], subject: "Weekly report" });
    expect(message.headers["X-Run-Id"]).toEqual([RUN_ID]);
    expect(receipt).toMatchObject({ accepted: ["a@allowed.test"], rejected: [] });
  });

  it("sends an HTML body as html and a text body as text", async () => {
    await mailer().send(mail({ subject: "html" }), signal());
    await mailer().send(mail({ subject: "text", body: "plain words", isHtml: false }), signal());

    const listed = await mailpit.messages();
    const bySubject = async (subject: string) =>
      mailpit.message(listed.find((entry) => entry.subject === subject)?.id ?? "");
    const html = await bySubject("html");
    const text = await bySubject("text");
    expect(html.html).toContain("<b>team</b>");
    expect(text.html).toBe("");
    expect(text.text.trim()).toBe("plain words");
  });

  it("shows cc in the headers; delivers bcc without writing it into the client's headers", async () => {
    const receipt = await mailer().send(
      mail({ cc: ["c@allowed.test"], bcc: ["hidden@allowed.test"] }),
      signal(),
    );

    const [listed] = await mailpit.messages();
    const message = await mailpit.message(listed?.id ?? "");
    expect(message.cc).toEqual(["c@allowed.test"]);
    expect(message.bcc).toEqual(["hidden@allowed.test"]);
    expect(message.clientHeaders).toContain("cc");
    expect(message.clientHeaders).not.toContain("bcc");
    expect([...receipt.accepted].sort()).toEqual(["a@allowed.test", "c@allowed.test", "hidden@allowed.test"]);
  });

  it("a partial refusal (allow-list) resolves, naming the refused address", async () => {
    const receipt = await mailer().send(mail({ to: ["a@allowed.test", "no@refused.test"] }), signal());

    expect(receipt).toMatchObject({ accepted: ["a@allowed.test"], rejected: ["no@refused.test"] });
    expect(await mailpit.messages()).toHaveLength(1);
  });

  it("refusing every recipient is permanent", async () => {
    const error = await failureOf(mailer().send(mail({ to: ["no@refused.test"] }), signal()));

    expect(error).toBeInstanceOf(MailError);
    expect(error).toMatchObject({ kind: "permanent" });
    expect((error as MailError).reason).not.toContain("refused.test");
  });

  it("a 451 from the server (Chaos) is temporary", async () => {
    await mailpit.setChaos(451);

    const error = await failureOf(mailer().send(mail(), signal()));

    expect(error).toBeInstanceOf(MailError);
    expect(error).toMatchObject({ kind: "temporary" });
    expect(await mailpit.messages()).toHaveLength(0);
  });

  it("an unreachable port is temporary", async () => {
    const closed = new NodemailerMailer({ host: "127.0.0.1", port: await unusedPort(), from: FROM });

    const error = await failureOf(closed.send(mail(), signal()));

    expect(error).toBeInstanceOf(MailError);
    expect(error).toMatchObject({ kind: "temporary" });
  });

  it("aborting while the server hangs rejects with the signal's reason within 1 s", async () => {
    const controller = new AbortController();
    const reason = new Error("attempt timed out");
    const sending = failureOf(hanging().send(mail(), controller.signal));

    await new Promise((resolve) => setTimeout(resolve, 100));
    controller.abort(reason);

    expect(await within(sending, 1000)).toBe("settled");
    expect(await sending).toBe(reason);
  });
});
