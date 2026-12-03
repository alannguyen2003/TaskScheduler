import type { HealthIndicator } from "@sta/application";
import type { Redis } from "../redis/redis-client.factory.js";
import { abortable } from "./abortable.js";

/**
 * Redis reachability: `PING` on the shared client. The client connects lazily, so the first
 * check starts the connection; afterwards ioredis reconnects in the background (FR-018).
 */
export class RedisHealthIndicator implements HealthIndicator {
  constructor(
    readonly name: string,
    private readonly redis: Redis,
  ) {}

  async check(signal: AbortSignal): Promise<void> {
    if (this.redis.status === "wait") {
      // Another check may already be connecting; PING below reports the real state either way.
      await abortable(this.redis.connect(), signal).catch((err: unknown) => {
        if (signal.aborted) throw err;
      });
    }
    await abortable(this.redis.ping(), signal);
  }
}
