export type LogLevel = "debug" | "info" | "warn" | "error" | "fatal";

export type LogFields = Readonly<Record<string, unknown>>;

/**
 * Structured logger. `event` is a stable dotted name such as `http.request_completed`
 * (contracts/logging.md); `msg` defaults to the event. Implementations add the current
 * correlation id themselves, so callers never pass it.
 */
export interface Logger {
  debug(event: string, fields?: LogFields, msg?: string): void;
  info(event: string, fields?: LogFields, msg?: string): void;
  warn(event: string, fields?: LogFields, msg?: string): void;
  error(event: string, fields?: LogFields, msg?: string): void;
  fatal(event: string, fields?: LogFields, msg?: string): void;
  /** A logger whose entries all carry `bindings`; the parent is unaffected. */
  child(bindings: LogFields): Logger;
}

export const LOGGER = Symbol("LOGGER");
