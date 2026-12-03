import { Redis } from "ioredis";

export interface RedisClientOptions {
  readonly redisUrl: string;
  /** Bounds the initial TCP connect, so readiness checks never hang on it. */
  readonly connectTimeoutMs: number;
  /**
   * Connection errors are reported here instead of being thrown. ioredis emits them as `error`
   * events, and an unhandled `error` event would crash the process (spec: a lost dependency must
   * never take the service down).
   */
  readonly onError?: (error: Error) => void;
}

/**
 * Creates a Redis client that connects lazily, fails commands fast while disconnected, and keeps
 * reconnecting in the background so readiness recovers without a restart (research R8, FR-018).
 */
export function createRedisClient(options: RedisClientOptions): Redis {
  const client = new Redis(options.redisUrl, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: options.connectTimeoutMs,
    // Never give up; back off up to 1 s between attempts.
    retryStrategy: (attempt) => Math.min(attempt * 100, 1000),
  });
  client.on("error", (error: Error) => options.onError?.(error));
  return client;
}

export type { Redis };
