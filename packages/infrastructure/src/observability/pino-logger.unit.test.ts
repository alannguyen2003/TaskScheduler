import { describe, expect, it } from "vitest";
import { PinoLogger, type PinoLoggerOptions } from "./pino-logger.js";

function capture(options: Partial<PinoLoggerOptions> = {}) {
  const lines: string[] = [];
  const logger = new PinoLogger({
    service: "api",
    level: "debug",
    destination: { write: (line: string) => void lines.push(line) },
    ...options,
  });
  const records = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { logger, records };
}

describe("PinoLogger", () => {
  it("writes one JSON record per line with time, level label, service, event and msg", () => {
    const { logger, records } = capture();

    logger.info("app.starting", { engine: "bullmq" });

    const [record] = records();
    expect(record).toMatchObject({
      level: "info",
      service: "api",
      event: "app.starting",
      msg: "app.starting",
    });
    expect(record?.engine).toBe("bullmq");
    expect(String(record?.time)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("adds the current correlation id via getCorrelationId, and omits it when there is none", () => {
    let current: string | undefined = "corr-1";
    const { logger, records } = capture({ getCorrelationId: () => current });

    logger.info("with.id");
    current = undefined;
    logger.info("without.id");

    const [withId, withoutId] = records();
    expect(withId?.correlationId).toBe("corr-1");
    expect(withoutId).not.toHaveProperty("correlationId");
  });

  it("serializes errors under err with type, message and stack", () => {
    const { logger, records } = capture();

    logger.error("http.unhandled_error", { err: new TypeError("boom") });

    expect(records()[0]?.err).toMatchObject({ type: "TypeError", message: "boom" });
    expect(String((records()[0]?.err as { stack?: string }).stack)).toContain("TypeError: boom");
  });

  it("exposes the underlying pino instance for pino-http", () => {
    const { logger } = capture();

    expect(typeof logger.raw.info).toBe("function");
  });
});
