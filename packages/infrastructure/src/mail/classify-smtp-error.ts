import { MailError } from "@sta/application";

// The research R11 classification table. Reasons are fixed texts built only from a known error
// code or a numeric SMTP reply code, never from the error's message or the server's response,
// which can quote addresses (M5).

/** Codes for a server that could not be reached or dropped the connection (no SMTP reply). */
const CONNECTION_CODES: ReadonlySet<string> = new Set([
  "ECONNECTION",
  "ETIMEDOUT",
  "ESOCKET",
  "EDNS",
  "ECONNREFUSED",
  "ECONNRESET",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
]);

/** Codes the table leaves to the executor's `EXECUTOR_ERROR`, whatever their reply code. */
const UNCLASSIFIED_CODES: ReadonlySet<string> = new Set(["EAUTH", "EMESSAGE"]);

type ReplyClass = "4xx" | "5xx";

function replyClass(value: unknown): ReplyClass | undefined {
  if (typeof value !== "number" || !Number.isInteger(value)) return undefined;
  if (value >= 400 && value <= 499) return "4xx";
  if (value >= 500 && value <= 599) return "5xx";
  return undefined;
}

interface SmtpErrorFields {
  readonly code?: unknown;
  readonly responseCode?: unknown;
  readonly rejectedErrors?: unknown;
}

/** The reply classes of an `EENVELOPE` error's per-recipient refusals. */
function recipientClasses(rejectedErrors: unknown): (ReplyClass | undefined)[] {
  if (!Array.isArray(rejectedErrors)) return [];
  return rejectedErrors.map((entry: unknown) =>
    typeof entry === "object" && entry !== null
      ? replyClass((entry as SmtpErrorFields).responseCode)
      : undefined,
  );
}

/**
 * Classifies a Nodemailer error as `temporary` or `permanent` (research R11), or `null` when the
 * table leaves it unclassified (`EAUTH`, `EMESSAGE`, anything unknown).
 */
export function classifySmtpError(error: unknown): MailError | null {
  if (typeof error !== "object" || error === null) return null;
  const { code, responseCode, rejectedErrors } = error as SmtpErrorFields;
  if (typeof code === "string" && UNCLASSIFIED_CODES.has(code)) return null;

  if (code === "EENVELOPE") {
    const classes = recipientClasses(rejectedErrors);
    if (classes.includes("4xx")) return new MailError("temporary", "recipients refused temporarily (4xx)");
    if (classes.length > 0 && classes.every((entry) => entry === "5xx"))
      return new MailError("permanent", "all recipients refused (5xx)");
  }

  const reply = replyClass(responseCode);
  if (reply === "4xx")
    return new MailError("temporary", `server refused temporarily (${String(responseCode)})`);
  if (reply === "5xx") return new MailError("permanent", `server refused (${String(responseCode)})`);

  if (responseCode === undefined && typeof code === "string" && CONNECTION_CODES.has(code))
    return new MailError("temporary", `connection failed (${code})`);
  return null;
}
