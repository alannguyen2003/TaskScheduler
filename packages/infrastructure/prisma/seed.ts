// Idempotent seed (FR-003). A standalone entry point, so it may read process.env (FR-015).
// Feature 001 has no data to seed; it only proves the database is reachable. Feature 002 adds data.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PinoLogger } from "../src/observability/pino-logger.js";
import { createPrismaClient } from "../src/persistence/prisma/prisma-client.factory.js";

const rootEnvFile = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const logger = new PinoLogger({ service: "seed", level: "info" });
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  logger.fatal("seed.failed", { reason: "DATABASE_URL is required" });
  process.exit(78);
}

const prisma = createPrismaClient({ databaseUrl, connectionTimeoutMs: 5000 });
try {
  await prisma.$queryRaw`SELECT 1`;
  logger.info("seed.nothing_to_seed", {}, "Nothing to seed in feature 001");
} catch (err) {
  logger.fatal("seed.failed", { err });
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
