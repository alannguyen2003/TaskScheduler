import type { LogLevel, Logger } from "../ports/logger.js";
import type { TestApi } from "./test-api.js";

export interface CapturedLogEntry {
  readonly level: LogLevel;
  readonly event: string;
  readonly msg: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface LoggerHarness {
  readonly logger: Logger;
  /** Everything written so far, oldest first, normalised to the port's vocabulary. */
  readonly entries: () => readonly CapturedLogEntry[];
}

const LEVELS: readonly LogLevel[] = ["debug", "info", "warn", "error", "fatal"];

/** Behaviour every `Logger` implementation must share (Constitution V; analysis C1). */
export function describeLoggerContract(
  t: TestApi,
  label: string,
  setup: (level: "debug" | "info") => LoggerHarness,
): void {
  t.describe(`Logger contract: ${label}`, () => {
    t.it("records each level method with its level and event", () => {
      const { logger, entries } = setup("debug");
      for (const level of LEVELS) logger[level](`test.${level}`);

      t.expect(entries().map((e) => [e.level, e.event])).toEqual(LEVELS.map((l) => [l, `test.${l}`]));
    });

    t.it("preserves the given fields", () => {
      const { logger, entries } = setup("debug");
      logger.info("test.fields", { scheduleId: "s-1", attempt: 2, nested: { ok: true } });

      t.expect(entries()[0]?.fields).toMatchObject({ scheduleId: "s-1", attempt: 2, nested: { ok: true } });
    });

    t.it("uses the event as the message when none is given, and the message when it is", () => {
      const { logger, entries } = setup("debug");
      logger.info("test.no_msg");
      logger.info("test.with_msg", {}, "Something readable");

      t.expect(entries().map((e) => e.msg)).toEqual(["test.no_msg", "Something readable"]);
    });

    t.it("adds child bindings to the child's entries only", () => {
      const { logger, entries } = setup("debug");
      const child = logger.child({ runId: "r-1" });
      child.info("test.child");
      logger.info("test.parent");

      const [fromChild, fromParent] = entries();
      t.expect(fromChild?.fields).toMatchObject({ runId: "r-1" });
      t.expect(fromParent?.fields.runId).toBeUndefined();
    });

    t.it("suppresses entries below the configured level", () => {
      const { logger, entries } = setup("info");
      logger.debug("test.hidden");
      logger.info("test.shown");

      t.expect(entries().map((e) => e.event)).toEqual(["test.shown"]);
    });
  });
}
