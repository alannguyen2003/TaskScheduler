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

  // T080 — every redaction path in contracts/logging.md (FR-026).
  describe("redaction", () => {
    const SECRET = "S3CRET";
    const fields = {
      req: {
        headers: {
          authorization: `Bearer ${SECRET}`,
          cookie: `s=${SECRET}`,
          "x-api-key": SECRET,
          accept: "*/*",
        },
      },
      user: { name: "ann", password: SECRET },
      config: {
        databaseUrl: `postgresql://app:${SECRET}@h/db`,
        redisUrl: `redis://:${SECRET}@h`,
        port: 3000,
      },
    };

    it.each([
      ["req.headers.authorization", (r: Fields) => r.req.headers.authorization],
      ["req.headers.cookie", (r: Fields) => r.req.headers.cookie],
      ['req.headers["x-api-key"]', (r: Fields) => r.req.headers["x-api-key"]],
      ["*.password", (r: Fields) => r.user.password],
      ["*.databaseUrl", (r: Fields) => r.config.databaseUrl],
      ["*.redisUrl", (r: Fields) => r.config.redisUrl],
    ])("renders %s as [REDACTED]", (_path, pick) => {
      const { logger, records } = capture();

      logger.info("redaction.check", fields);

      expect(pick(records()[0] as unknown as Fields)).toBe("[REDACTED]");
    });

    it("keeps non-secret fields and leaks no secret anywhere, also through child loggers", () => {
      const { logger, records } = capture();

      logger.child({ scope: "child" }).info("redaction.check", fields);

      const [record] = records() as unknown as Fields[];
      expect(record?.req.headers.accept).toBe("*/*");
      expect(record?.user.name).toBe("ann");
      expect(record?.config.port).toBe(3000);
      expect(JSON.stringify(record)).not.toContain(SECRET);
    });
  });
});

interface Fields {
  req: { headers: Record<string, string> };
  user: { name: string; password: string };
  config: { databaseUrl: string; redisUrl: string; port: number };
}
