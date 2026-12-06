import type { MailReceipt, Mailer, OutgoingMail } from "@sta/application";
import nodemailer, { type Transporter } from "nodemailer";
import { classifySmtpError } from "./classify-smtp-error.js";

export interface NodemailerMailerOptions {
  /** `SMTP_HOST`: only a local server outside production (FR-032, the config rule). */
  readonly host: string;
  /** `SMTP_PORT`. */
  readonly port: number;
  /** `SMTP_FROM`: the sender of every message (M1). */
  readonly from: string;
  /** Connection, greeting and socket timeouts. Default 10 s (research R11). */
  readonly timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/** An address as Nodemailer reports it: a string or `{ name, address }`. */
type ReportedAddress = string | { readonly address: string };

const addressesOf = (list: readonly ReportedAddress[] | undefined): string[] =>
  (list ?? []).map((entry) => (typeof entry === "string" ? entry : entry.address));

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

/**
 * An error the table leaves unclassified, stripped to its name and code: its message and the
 * server's response can quote addresses (M5, SC-007).
 */
function unclassified(error: unknown): Error {
  const { name, code } = (typeof error === "object" && error !== null ? error : {}) as {
    name?: unknown;
    code?: unknown;
  };
  const stripped = new Error("SMTP send failed") as Error & { code?: string };
  if (typeof name === "string" && IDENTIFIER.test(name)) stripped.name = name;
  if (typeof code === "string" && IDENTIFIER.test(code)) stripped.code = code;
  return stripped;
}

/** Rejects with the signal's reason as soon as it aborts (Nodemailer cannot be cancelled). */
function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason as Error);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  return Promise.race([work, aborted]).finally(() => {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  });
}

/**
 * The `Mailer` over SMTP (research R11): one unpooled connection per message, no auth, STARTTLS
 * at the library default. Failures go through the R11 table (`classifySmtpError`).
 */
export class NodemailerMailer implements Mailer {
  readonly #from: string;
  readonly #transport: Transporter;

  constructor(options: NodemailerMailerOptions) {
    const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#from = options.from;
    this.#transport = nodemailer.createTransport({
      host: options.host,
      port: options.port,
      secure: false,
      pool: false,
      connectionTimeout: timeout,
      greetingTimeout: timeout,
      socketTimeout: timeout,
    });
  }

  async send(mail: OutgoingMail, signal: AbortSignal): Promise<MailReceipt> {
    signal.throwIfAborted();
    const sending = this.#transport.sendMail({
      from: this.#from,
      to: [...mail.to],
      ...(mail.cc.length > 0 ? { cc: [...mail.cc] } : {}),
      // Nodemailer puts bcc in the envelope only, never in a header (US3 scenario 3).
      ...(mail.bcc.length > 0 ? { bcc: [...mail.bcc] } : {}),
      subject: mail.subject,
      ...(mail.isHtml ? { html: mail.body } : { text: mail.body }),
      headers: { ...mail.headers },
    });
    // After an abort the send goes on until its own timeout; its outcome no longer matters.
    sending.catch(() => undefined);
    try {
      const info = await raceAbort(sending, signal);
      return {
        messageId: info.messageId,
        accepted: addressesOf(info.accepted),
        rejected: addressesOf(info.rejected),
      };
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw classifySmtpError(error) ?? unclassified(error);
    }
  }
}
