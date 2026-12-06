import { MailError, type Mailer, type OutgoingMail } from "../ports/mailer.js";
import type { TestApi } from "./test-api.js";

export interface MailerHarness {
  /** A mailer whose server refuses (5xx) every address in `refused` and accepts the others. */
  readonly make: () => Mailer | Promise<Mailer>;
  /** A mailer whose sends never finish until their signal aborts (M4). */
  readonly makeBlocking: () => Mailer | Promise<Mailer>;
  /** Addresses the server accepts (at least three) and refuses (at least two). */
  readonly accepted: readonly string[];
  readonly refused: readonly string[];
  /** The configured sender (M1). */
  readonly from: string;
  /** Forgets every delivered message; called at the start of each case. */
  readonly reset: () => Promise<void>;
  /** The messages the server received since `reset`, oldest first. */
  readonly delivered: () => Promise<readonly { readonly from: string; readonly subject: string }[]>;
}

const MARKER = "S3CRET-MAIL-BODY";

/** Whether `promise` settles before `ms` elapse (timers only: application code never reads the clock). */
function within(promise: Promise<unknown>, ms: number): Promise<"settled" | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), ms)));
  const settled = promise.then(
    () => "settled" as const,
    () => "settled" as const,
  );
  return Promise.race([settled, late]).finally(() => clearTimeout(timer));
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

/**
 * `Mailer` obligations every implementation shares (specs/004-task-handlers/contracts/ports.md
 * M1, M2, M4, M5). M3, the classification table, is tested against `NodemailerMailer` itself.
 */
export function describeMailerContract(t: TestApi, label: string, harness: MailerHarness): void {
  const mail = (to: readonly string[], extra: Partial<OutgoingMail> = {}): OutgoingMail => ({
    to,
    cc: [],
    bcc: [],
    subject: `contract ${MARKER}`,
    body: `<p>${MARKER}</p>`,
    isHtml: true,
    headers: { "X-Run-Id": "0193a3f2-0000-7000-8000-00000000ma11" },
    ...extra,
  });
  const [first = "", second = "", third = ""] = harness.accepted;
  const [refusedA = "", refusedB = ""] = harness.refused;

  t.describe(`Mailer contract: ${label}`, () => {
    t.it(
      "M1: one send delivers exactly one message, from the configured sender, to every recipient",
      async () => {
        await harness.reset();
        const mailer = await harness.make();

        const receipt = await mailer.send(
          mail([first], { cc: [second], bcc: [third] }),
          new AbortController().signal,
        );

        t.expect(receipt.messageId.length > 0).toBe(true);
        t.expect([...receipt.accepted].sort()).toEqual([first, second, third].sort());
        t.expect(receipt.rejected).toEqual([]);
        const delivered = await harness.delivered();
        t.expect(delivered).toHaveLength(1);
        t.expect(delivered[0]?.from).toBe(harness.from);
      },
    );

    t.it("M2: a partial refusal resolves, with the refused addresses in rejected", async () => {
      await harness.reset();
      const mailer = await harness.make();

      const receipt = await mailer.send(mail([first, refusedA]), new AbortController().signal);

      t.expect(receipt.accepted).toEqual([first]);
      t.expect(receipt.rejected).toEqual([refusedA]);
      t.expect(await harness.delivered()).toHaveLength(1);
    });

    t.it(
      "M5: refusing every recipient is a permanent MailError whose reason has no address or body",
      async () => {
        await harness.reset();
        const mailer = await harness.make();

        const error = await rejectionOf(
          mailer.send(mail([refusedA, refusedB]), new AbortController().signal),
        );

        t.expect(error instanceof MailError).toBe(true);
        const failure = error as MailError;
        t.expect(failure.kind).toBe("permanent");
        t.expect(failure.message).toBe(failure.reason);
        for (const text of [refusedA, refusedB, MARKER]) t.expect(failure.reason.includes(text)).toBe(false);
        t.expect(await harness.delivered()).toHaveLength(0);
      },
    );

    t.it("M4: an already aborted signal rejects with its reason, sending nothing", async () => {
      await harness.reset();
      const mailer = await harness.make();
      const controller = new AbortController();
      const reason = new Error("attempt timed out");
      controller.abort(reason);

      t.expect(await rejectionOf(mailer.send(mail([first]), controller.signal))).toBe(reason);
      t.expect(await harness.delivered()).toHaveLength(0);
    });

    t.it("M4: aborting a send in progress rejects with the signal's reason within 1 s", async () => {
      const mailer = await harness.makeBlocking();
      const controller = new AbortController();
      const reason = new Error("attempt timed out");
      const sending = rejectionOf(mailer.send(mail([first]), controller.signal));

      await new Promise((resolve) => setTimeout(resolve, 50));
      controller.abort(reason);

      t.expect(await within(sending, 1000)).toBe("settled");
      t.expect(await sending).toBe(reason);
    });
  });
}
