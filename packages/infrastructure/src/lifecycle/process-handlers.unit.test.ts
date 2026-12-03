// T088 — written before the implementation (T091).
import { EventEmitter } from "node:events";
import { InMemoryLogger } from "@sta/application/testing";
import { describe, expect, it, vi } from "vitest";
import { installProcessHandlers } from "./process-handlers.js";

function setup() {
  const processLike = new EventEmitter();
  const logger = new InMemoryLogger();
  const shutdown = vi.fn<(reason: string, exitCode?: number) => Promise<void>>(() => Promise.resolve());
  installProcessHandlers({ processLike, logger, shutdown });
  return { processLike, logger, shutdown };
}

describe("installProcessHandlers (R7 process safety)", () => {
  it("logs an unhandled rejection as fatal with err, then shuts down with exit code 1", () => {
    const { processLike, logger, shutdown } = setup();
    const reason = new Error("nobody awaited me");

    processLike.emit("unhandledRejection", reason, Promise.resolve());

    const [record] = logger.byEvent("process.unhandled_rejection");
    expect(record?.level).toBe("fatal");
    expect(record?.fields.err).toBe(reason);
    expect(shutdown).toHaveBeenCalledWith("unhandledRejection", 1);
  });

  it("logs an uncaught exception as fatal with err, then shuts down with exit code 1", () => {
    const { processLike, logger, shutdown } = setup();
    const error = new TypeError("boom");

    processLike.emit("uncaughtException", error);

    const [record] = logger.byEvent("process.uncaught_exception");
    expect(record?.level).toBe("fatal");
    expect(record?.fields.err).toBe(error);
    expect(shutdown).toHaveBeenCalledWith("uncaughtException", 1);
  });
});
