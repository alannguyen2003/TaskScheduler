import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client.js";

export interface PrismaClientOptions {
  readonly databaseUrl: string;
  /** How long to wait for a pooled connection before failing (bounds readiness checks). */
  readonly connectionTimeoutMs: number;
}

/**
 * Creates a Prisma client over the `pg` driver adapter (required by Prisma 7). Connects lazily on
 * first query, so services boot even when the database is down (spec edge case; analysis M3).
 */
export function createPrismaClient(options: PrismaClientOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.databaseUrl,
    connectionTimeoutMillis: options.connectionTimeoutMs,
  });
  return new PrismaClient({ adapter });
}

export { PrismaClient };
