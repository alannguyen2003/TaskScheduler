// Mailpit for the mail integration tests and the worker e2e harness (004 T048, research R11).
// Not part of the package's public API: imported by relative path, like health/test-support.ts.
import { execFile } from "node:child_process";
import { createServer } from "node:net";
import { promisify } from "node:util";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";

const run = promisify(execFile);

export const MAILPIT_IMAGE = "axllent/mailpit:v1.29";

/** A TCP port nothing listens on right now. */
export function unusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port")),
      );
    });
  });
}

/** An address as Mailpit's REST API returns it. */
interface ApiAddress {
  readonly Name: string;
  readonly Address: string;
}

/** A message as Mailpit's REST API lists it (`GET /api/v1/messages`). */
export interface MailpitSummary {
  readonly id: string;
  readonly messageId: string;
  readonly from: string;
  readonly to: string[];
  readonly cc: string[];
  /** Envelope recipients not in To/Cc: Mailpit derives these, they are not client headers. */
  readonly bcc: string[];
  readonly subject: string;
}

/** One message in full (`GET /api/v1/message/{id}` plus its headers and raw source). */
export interface MailpitMessage extends MailpitSummary {
  readonly text: string;
  readonly html: string;
  /** Header name → values, as Mailpit reports them (including its own `Bcc`, see `clientHeaders`). */
  readonly headers: Readonly<Record<string, string[]>>;
  /**
   * The header block the client wrote, lower-cased names: the raw message's headers after the
   * ones Mailpit prepends on receipt (`Bcc`, `Return-Path`, `Received`).
   */
  readonly clientHeaders: readonly string[];
}

export interface MailpitOptions {
  /** `MP_SMTP_ALLOWED_RECIPIENTS`: a regular expression; other recipients get `550`. */
  readonly allowedRecipients?: string;
  /** `MP_ENABLE_CHAOS`, so `setChaos` can make Mailpit answer `451`. */
  readonly chaos?: boolean;
}

export interface Mailpit {
  readonly host: string;
  readonly smtpPort: number;
  readonly apiUrl: string;
  messages(): Promise<MailpitSummary[]>;
  message(id: string): Promise<MailpitMessage>;
  /** Deletes every message. */
  clear(): Promise<void>;
  /** Every `RCPT TO` answers `code` (e.g. 451), or normal service again with `null`. */
  setChaos(code: number | null): Promise<void>;
  /** Stops the container, keeping its ports, so `start` brings the same address back. */
  pause(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

const addresses = (list: readonly ApiAddress[] | null | undefined): string[] =>
  (list ?? []).map((entry) => entry.Address);

interface ApiSummary {
  readonly ID: string;
  readonly MessageID: string;
  readonly From: ApiAddress;
  readonly To: ApiAddress[] | null;
  readonly Cc: ApiAddress[] | null;
  readonly Bcc: ApiAddress[] | null;
  readonly Subject: string;
}

function summary(api: ApiSummary): MailpitSummary {
  return {
    id: api.ID,
    messageId: api.MessageID,
    from: api.From.Address,
    to: addresses(api.To),
    cc: addresses(api.Cc),
    bcc: addresses(api.Bcc),
    subject: api.Subject,
  };
}

/** Header names of the raw message after Mailpit's own `Received` trace (the client's headers). */
function clientHeaderNames(raw: string): string[] {
  const head = raw.split(/\r?\n\r?\n/, 1)[0] ?? "";
  const names = head
    .split(/\r?\n/)
    .filter((line) => /^[!-9;-~]+:/.test(line))
    .map((line) => line.slice(0, line.indexOf(":")).toLowerCase());
  const lastTrace = names.lastIndexOf("received");
  return names.slice(lastTrace + 1);
}

/** Starts Mailpit on fixed, free host ports (so a paused container comes back at the same address). */
export async function startMailpit(options: MailpitOptions = {}): Promise<Mailpit> {
  const [smtpPort, httpPort] = await Promise.all([unusedPort(), unusedPort()]);
  const environment: Record<string, string> = {};
  if (options.allowedRecipients !== undefined)
    environment.MP_SMTP_ALLOWED_RECIPIENTS = options.allowedRecipients;
  if (options.chaos) environment.MP_ENABLE_CHAOS = "true";
  const container: StartedTestContainer = await new GenericContainer(MAILPIT_IMAGE)
    .withEnvironment(environment)
    .withExposedPorts({ container: 1025, host: smtpPort }, { container: 8025, host: httpPort })
    .withWaitStrategy(Wait.forHttp("/livez", 8025))
    .start();
  const host = container.getHost();
  const apiUrl = `http://${host}:${httpPort}/api/v1`;

  const api = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(`${apiUrl}${path}`, init);
    if (!response.ok) throw new Error(`Mailpit ${init?.method ?? "GET"} ${path}: ${response.status}`);
    // Some calls (DELETE /messages) answer plain text "ok".
    const json = response.headers.get("content-type")?.includes("application/json") ?? false;
    return (json ? await response.json() : await response.text()) as T;
  };

  const waitUntilLive = async (): Promise<void> => {
    for (let tries = 0; tries < 100; tries += 1) {
      try {
        if ((await fetch(`http://${host}:${httpPort}/livez`)).ok) return;
      } catch {
        // not up yet
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("Mailpit did not come back");
  };

  return {
    host,
    smtpPort,
    apiUrl,
    async messages() {
      const page = await api<{ messages: ApiSummary[] }>("/messages");
      return page.messages.map(summary);
    },
    async message(id) {
      const [detail, headers, raw] = await Promise.all([
        api<ApiSummary & { Text: string; HTML: string }>(`/message/${id}`),
        api<Record<string, string[]>>(`/message/${id}/headers`),
        fetch(`${apiUrl}/message/${id}/raw`).then((response) => response.text()),
      ]);
      return {
        ...summary(detail),
        text: detail.Text,
        html: detail.HTML,
        headers,
        clientHeaders: clientHeaderNames(raw),
      };
    },
    async clear() {
      await api("/messages", { method: "DELETE" });
    },
    async setChaos(code) {
      await api("/chaos", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ Recipient: { ErrorCode: code ?? 451, Probability: code === null ? 0 : 100 } }),
      });
    },
    async pause() {
      await run("docker", ["stop", "--time", "1", container.getId()]);
    },
    async start() {
      await run("docker", ["start", container.getId()]);
      await waitUntilLive();
    },
    async stop() {
      await container.stop();
    },
  };
}
