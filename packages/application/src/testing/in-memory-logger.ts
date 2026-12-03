import type { LogFields, LogLevel, Logger } from "../ports/logger.js";
import type { CapturedLogEntry } from "./logger.contract.js";

const RANK: Readonly<Record<LogLevel, number>> = { debug: 20, info: 30, warn: 40, error: 50, fatal: 60 };

/** `Logger` that records entries in memory, for assertions in unit tests. */
export class InMemoryLogger implements Logger {
  readonly #minRank: number;
  readonly #sink: CapturedLogEntry[];
  readonly #bindings: LogFields;

  constructor(options: { level?: LogLevel } = {}, sink: CapturedLogEntry[] = [], bindings: LogFields = {}) {
    this.#minRank = RANK[options.level ?? "debug"];
    this.#sink = sink;
    this.#bindings = bindings;
  }

  /** Entries from this logger and all of its children, oldest first. */
  get entries(): readonly CapturedLogEntry[] {
    return this.#sink;
  }

  /** Entries with the given event name. */
  byEvent(event: string): readonly CapturedLogEntry[] {
    return this.#sink.filter((entry) => entry.event === event);
  }

  debug(event: string, fields?: LogFields, msg?: string): void {
    this.#write("debug", event, fields, msg);
  }

  info(event: string, fields?: LogFields, msg?: string): void {
    this.#write("info", event, fields, msg);
  }

  warn(event: string, fields?: LogFields, msg?: string): void {
    this.#write("warn", event, fields, msg);
  }

  error(event: string, fields?: LogFields, msg?: string): void {
    this.#write("error", event, fields, msg);
  }

  fatal(event: string, fields?: LogFields, msg?: string): void {
    this.#write("fatal", event, fields, msg);
  }

  child(bindings: LogFields): InMemoryLogger {
    const level = (Object.keys(RANK) as LogLevel[]).find((key) => RANK[key] === this.#minRank) ?? "debug";
    return new InMemoryLogger({ level }, this.#sink, { ...this.#bindings, ...bindings });
  }

  #write(level: LogLevel, event: string, fields: LogFields | undefined, msg: string | undefined): void {
    if (RANK[level] < this.#minRank) return;
    this.#sink.push({ level, event, msg: msg ?? event, fields: { ...this.#bindings, ...fields } });
  }
}
