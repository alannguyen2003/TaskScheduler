import type { HealthIndicator } from "@sta/application";
import type { PrismaClient } from "../persistence/prisma/prisma-client.factory.js";
import { abortable } from "./abortable.js";

/** Database reachability: one `SELECT 1` through the shared Prisma client (research R8). */
export class PrismaHealthIndicator implements HealthIndicator {
  constructor(
    readonly name: string,
    private readonly prisma: PrismaClient,
  ) {}

  async check(signal: AbortSignal): Promise<void> {
    await abortable(this.prisma.$queryRaw`SELECT 1`, signal);
  }
}
