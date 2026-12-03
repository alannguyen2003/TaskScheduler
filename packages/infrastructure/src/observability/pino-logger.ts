import { createRequire } from "node:module";
import type { LogFields, Logger } from "@sta/application";
import { pino, type DestinationStream, type Logger as Pino } from "pino";

export type PinoLevel = "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";

export interface PinoLoggerOptions {
  readonly service: string;
  readonly level: PinoLevel;
  /** Human-readable output for local development only (`LOG_PRETTY`). Never in containers. */
  readonly pretty?: boolean;
  /** Supplies the current correlation id; it is added to every record automatically (FR-022). */
  readonly getCorrelationId?: () => string | undefined;
  /** Where records go; stdout by default. Tests pass an in-memory stream. */
  readonly destination?: DestinationStream;
}

/** Resolves pino-pretty only when asked for; it is a dev-only dependency. */
function prettyDestination(): DestinationStream | undefined {
  try {
    const target = createRequire(import.meta.url).resolve("pino-pretty");
    return pino.transport<Record<string, unknown>>({ target, options: { singleLine: true } });
  } catch {
    return undefined;
  }
}

/** Replaced with "[REDACTED]" wherever they appear (contracts/logging.md, FR-026). */
export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-api-key"]',
  "*.password",
  "*.databaseUrl",
  "*.redisUrl",
];

function createPino(options: PinoLoggerOptions): Pino {
  const destination =
    options.destination ??
    (options.pretty ? prettyDestination() : undefined) ??
    pino.destination({ dest: 1, sync: true });
  const getCorrelationId = options.getCorrelationId;
  return pino(
    {
      level: options.level,
      base: { service: options.service },
      timestamp: pino.stdTimeFunctions.isoTime,
      messageKey: "msg",
      redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
      formatters: { level: (label) => ({ level: label }) },
      mixin: () => {
        const correlationId = getCorrelationId?.();
        return correlationId === undefined ? {} : { correlationId };
      },
    },
    destination,
  );
}

/** `Logger` port adapter: one JSON record per line (contracts/logging.md). */
export class PinoLogger implements Logger {
  readonly #pino: Pino;

  constructor(options: PinoLoggerOptions | { readonly pino: Pino }) {
    this.#pino = "pino" in options ? options.pino : createPino(options);
  }

  /** The underlying pino instance, for pino-http in the api. */
  get raw(): Pino {
    return this.#pino;
  }

  debug(event: string, fields?: LogFields, msg?: string): void {
    this.#pino.debug({ ...fields, event }, msg ?? event);
  }

  info(event: string, fields?: LogFields, msg?: string): void {
    this.#pino.info({ ...fields, event }, msg ?? event);
  }

  warn(event: string, fields?: LogFields, msg?: string): void {
    this.#pino.warn({ ...fields, event }, msg ?? event);
  }

  error(event: string, fields?: LogFields, msg?: string): void {
    this.#pino.error({ ...fields, event }, msg ?? event);
  }

  fatal(event: string, fields?: LogFields, msg?: string): void {
    this.#pino.fatal({ ...fields, event }, msg ?? event);
  }

  child(bindings: LogFields): PinoLogger {
    return new PinoLogger({ pino: this.#pino.child(bindings) });
  }
}
