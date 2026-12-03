// T044 — PrismaHealthIndicator against a real Postgres: contract, down on stop, recovery on start.
import { describeHealthIndicatorContract } from "@sta/application/testing";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaClient, type PrismaClient } from "../persistence/prisma/prisma-client.factory.js";
import { PrismaHealthIndicator } from "./prisma-health-indicator.js";
import { dockerStart, dockerStop, freePort, freshSignal, untilSucceeds } from "./test-support.js";

const TIMEOUT_MS = 2000;
let container: StartedPostgreSqlContainer;
let databaseUrl: string;
const clients: PrismaClient[] = [];

function indicatorFor(url: string): PrismaHealthIndicator {
  const prisma = createPrismaClient({ databaseUrl: url, connectionTimeoutMs: TIMEOUT_MS });
  clients.push(prisma);
  return new PrismaHealthIndicator("database", prisma);
}

beforeAll(async () => {
  const port = await freePort();
  container = await new PostgreSqlContainer("postgres:17-alpine")
    .withExposedPorts({ container: 5432, host: port })
    .start();
  databaseUrl = container.getConnectionUri();
});

afterAll(async () => {
  await Promise.all(clients.map((client) => client.$disconnect()));
  await container?.stop();
});

describeHealthIndicatorContract({ describe, it, expect }, "PrismaHealthIndicator", {
  makeUp: () => indicatorFor(databaseUrl),
  makeDown: () => indicatorFor("postgresql://nobody:nothing@127.0.0.1:1/none"),
});

describe("PrismaHealthIndicator lifecycle (FR-018, SC-004)", () => {
  it("goes down when Postgres stops and recovers on the same client within 5 s of it accepting connections", async () => {
    const indicator = indicatorFor(databaseUrl);
    await indicator.check(freshSignal());

    await dockerStop(container.getId());
    await expect(indicator.check(freshSignal())).rejects.toThrow();

    await dockerStart(container.getId());
    // Wait until a brand-new connection works, then time the existing client's recovery.
    await untilSucceeds(async () => {
      const client = new pg.Client({ connectionString: databaseUrl });
      await client.connect();
      await client.end();
    }, 60_000);
    const recoveredAfterMs = await untilSucceeds(() => indicator.check(freshSignal()), 5000);

    expect(recoveredAfterMs).toBeLessThanOrEqual(5000);
  });
});
