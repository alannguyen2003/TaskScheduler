import { Redis } from "ioredis";

export interface BullMqConnectionOptions {
  readonly redisUrl: string;
  /** Bounds each TCP connect, so a hand-off or `check` never hangs on a dead Redis. */
  readonly connectTimeoutMs?: number;
  /** ioredis reports connection loss as `error` events; unhandled, one would crash the process. */
  readonly onError: (error: Error) => void;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 2000;

// Never give up reconnecting; back off up to 1 s between attempts (FR-036).
const retryStrategy = (attempt: number): number => Math.min(attempt * 100, 1000);

/**
 * The producer connection, used by the `Queue` and by `check` (research R11). Commands fail fast
 * while Redis is down (`enableOfflineQueue: false`), so a hand-off rejects instead of queueing,
 * which is 002's "not handed off" path (P6). Connects lazily: BullMQ connects it on first use.
 */
export function createQueueConnection(options: BullMqConnectionOptions): Redis {
  const client = new Redis(options.redisUrl, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
    retryStrategy,
  });
  client.on("error", options.onError);
  return client;
}

/**
 * The consumer connection, used by the `Worker`. BullMQ needs `maxRetriesPerRequest: null` for
 * its blocking commands, and duplicates this client for the blocking one. Connects lazily.
 */
export function createWorkerConnection(options: BullMqConnectionOptions): Redis {
  const client = new Redis(options.redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
    connectTimeout: options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
    retryStrategy,
  });
  client.on("error", options.onError);
  return client;
}
