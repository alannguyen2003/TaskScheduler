import { MailError, type MailReceipt, type Mailer, type OutgoingMail } from "../ports/mailer.js";

/**
 * How the next send behaves:
 * - `accept`: every recipient accepted;
 * - `refuse-some`: recipients matching `refuses` are refused; refusing all of them is permanent,
 *   as a server answering 5xx to each would be;
 * - `refuse-all-permanent`: a permanent failure;
 * - `fail-temporary`: a temporary failure (the server is unreachable);
 * - `block`: never settles until the signal aborts.
 */
export type RecordingMailerMode =
  "accept" | "refuse-some" | "refuse-all-permanent" | "fail-temporary" | "block";

export interface RecordingMailerOptions {
  readonly mode?: RecordingMailerMode;
  /** The configured sender. Default `scheduler@local.test`. */
  readonly from?: string;
  /** Which recipients `refuse-some` refuses. Default: addresses containing "refused". */
  readonly refuses?: (address: string) => boolean;
}

/** A message the mailer delivered, as a mail server would have received it. */
export interface DeliveredMail {
  readonly mail: OutgoingMail;
  readonly from: string;
  readonly messageId: string;
  readonly accepted: readonly string[];
}

async function untilAborted(signal: AbortSignal): Promise<never> {
  await new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
  throw signal.reason;
}

/** A scriptable `Mailer` for tests: records what it delivered and never touches the network. */
export class RecordingMailer implements Mailer {
  readonly from: string;
  readonly delivered: DeliveredMail[] = [];
  /** Every call, delivered or not. */
  readonly calls: OutgoingMail[] = [];
  readonly #mode: RecordingMailerMode;
  readonly #refuses: (address: string) => boolean;
  readonly #script: RecordingMailerMode[] = [];
  #sequence = 0;

  constructor(options: RecordingMailerOptions = {}) {
    this.#mode = options.mode ?? "accept";
    this.from = options.from ?? "scheduler@local.test";
    this.#refuses = options.refuses ?? ((address) => address.includes("refused"));
  }

  /** Modes for the next calls, in order; afterwards the default mode applies again. */
  script(...modes: RecordingMailerMode[]): this {
    this.#script.push(...modes);
    return this;
  }

  async send(mail: OutgoingMail, signal: AbortSignal): Promise<MailReceipt> {
    if (signal.aborted) throw signal.reason;
    this.calls.push(mail);
    const mode = this.#script.shift() ?? this.#mode;
    switch (mode) {
      case "block":
        return untilAborted(signal);
      case "fail-temporary":
        throw new MailError("temporary", "connection refused");
      case "refuse-all-permanent":
        throw new MailError("permanent", "all recipients refused (5xx)");
      case "accept":
      case "refuse-some":
        break;
    }
    const recipients = [...mail.to, ...mail.cc, ...mail.bcc];
    const rejected = mode === "refuse-some" ? recipients.filter((address) => this.#refuses(address)) : [];
    const accepted = recipients.filter((address) => !rejected.includes(address));
    if (accepted.length === 0) throw new MailError("permanent", "all recipients refused (5xx)");
    this.#sequence += 1;
    const messageId = `<recording-${this.#sequence}@${this.from.split("@")[1] ?? "local.test"}>`;
    this.delivered.push({ mail, from: this.from, messageId, accepted });
    return Promise.resolve({ messageId, accepted, rejected });
  }
}
