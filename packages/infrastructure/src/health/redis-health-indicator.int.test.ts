// T044 — RedisHealthIndicator against a real Redis: contract, down on stop, recovery on start.
import { describeHealthIndicatorContract } from "@sta/application/testing";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRedisClient, type Redis } from "../redis/redis-client.factory.js";
import { RedisHealthIndicator } from "./redis-health-indicator.js";
import { dockerStart, dockerStop, freePort, freshSignal, untilSucceeds } from "./test-support.js";

let container: StartedRedisContainer;
let redisUrl: string;
const clients: Redis[] = [];

function client(url: string): Redis {
  const redis = createRedisClient({ redisUrl: url, connectTimeoutMs: 2000 });
  clients.push(redis);
  return redis;
}

beforeAll(async () => {
  const port = await freePort();
  container = await new RedisContainer("redis:7-alpine")
    .withExposedPorts({ container: 6379, host: port })
    .start();
  redisUrl = container.getConnectionUrl();
});

afterAll(async () => {
  for (const redis of clients) redis.disconnect();
  await container?.stop();
});

describeHealthIndicatorContract({ describe, it, expect }, "RedisHealthIndicator", {
  makeUp: () => new RedisHealthIndicator("engine", client(redisUrl)),
  makeDown: () => new RedisHealthIndicator("engine", client("redis://127.0.0.1:1")),
});

describe("RedisHealthIndicator lifecycle (FR-018, SC-004)", () => {
  it("goes down when Redis stops and recovers on the same client within 5 s of it accepting connections", async () => {
    const indicator = new RedisHealthIndicator("engine", client(redisUrl));
    await indicator.check(freshSignal());

    await dockerStop(container.getId());
    await expect(indicator.check(freshSignal())).rejects.toThrow();

    await dockerStart(container.getId());
    await untilSucceeds(async () => {
      const probe = client(redisUrl);
      await probe.connect();
      await probe.ping();
      probe.disconnect();
    }, 60_000);
    const recoveredAfterMs = await untilSucceeds(() => indicator.check(freshSignal()), 5000);

    expect(recoveredAfterMs).toBeLessThanOrEqual(5000);
  });
});
