/** One message to send (specs/004-task-handlers/contracts/ports.md#mailer). */
export interface OutgoingMail {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  /** Envelope only: never written to a header. */
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly body: string;
  /** The body is HTML when true, plain text otherwise. */
  readonly isHtml: boolean;
  /** Extra headers, e.g. `{ "X-Run-Id": runId }` (FR-033). */
  readonly headers: Readonly<Record<string, string>>;
}

export interface MailReceipt {
  /** The message's `Message-ID` (FR-030). */
  readonly messageId: string;
  readonly accepted: string[];
  readonly rejected: string[];
}

export type MailFailureKind = "temporary" | "permanent";

/**
 * A classified send failure (research R11): `temporary` (unreachable, 4xx) is retried,
 * `permanent` (5xx, every recipient refused) is not. `reason` is a fixed text, never an address
 * or body text (M5); it is also the message.
 */
export class MailError extends Error {
  readonly kind: MailFailureKind;
  readonly reason: string;

  constructor(kind: MailFailureKind, reason: string) {
    super(reason);
    this.name = "MailError";
    this.kind = kind;
    this.reason = reason;
  }
}

/**
 * Obligations M1–M5:
 * - one call sends at most one message, from the configured sender (M1);
 * - a partial refusal resolves, the refused addresses in `rejected` (M2);
 * - the research R11 table decides `temporary` or `permanent` (M3);
 * - an aborted signal rejects within 1 s (M4);
 * - `MailError.reason` never contains an address or body text (M5).
 */
export interface Mailer {
  send(mail: OutgoingMail, signal: AbortSignal): Promise<MailReceipt>;
}

export const MAILER = Symbol("MAILER");
