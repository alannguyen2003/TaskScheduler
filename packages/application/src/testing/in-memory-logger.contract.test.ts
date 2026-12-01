import { describe, expect, it } from "vitest";
import { InMemoryLogger } from "./in-memory-logger.js";
import { describeLoggerContract } from "./logger.contract.js";

describeLoggerContract({ describe, it, expect }, "InMemoryLogger", (level) => {
  const logger = new InMemoryLogger({ level });
  return { logger, entries: () => logger.entries };
});
