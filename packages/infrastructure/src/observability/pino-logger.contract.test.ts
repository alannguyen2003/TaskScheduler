import { describeLoggerContract, type CapturedLogEntry } from "@sta/application/testing";
import { describe, expect, it } from "vitest";
import { PinoLogger } from "./pino-logger.js";

const RESERVED = new Set(["level", "time", "service", "event", "msg"]);

describeLoggerContract({ describe, it, expect }, "PinoLogger", (level) => {
  const lines: string[] = [];
  const logger = new PinoLogger({
    service: "test",
    level,
    destination: { write: (l) => void lines.push(l) },
  });
  const entries = (): CapturedLogEntry[] =>
    lines.map((line) => {
      const record = JSON.parse(line) as Record<string, unknown>;
      return {
        level: record.level as CapturedLogEntry["level"],
        event: String(record.event),
        msg: String(record.msg),
        fields: Object.fromEntries(Object.entries(record).filter(([key]) => !RESERVED.has(key))),
      };
    });
  return { logger, entries };
});
