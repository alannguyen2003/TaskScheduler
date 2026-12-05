// T003 — BullMQ 6.7 API spike, kept as a test: pins the library behaviour that research R11 (the
// BullMQ engine) relies on, so an upgrade that changes it fails here first.
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { DelayedError, Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

interface SpikeData {
  readonly value: string;
}

let container: StartedRedisContainer;
let redisUrl: string;
const closers: (() => Promise<void>)[] = [];
let prefixCounter = 0;

beforeAll(async () => {
  container = await new RedisContainer("redis:7-alpine").start();
  redisUrl = container.getConnectionUrl();
});

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

afterAll(async () => {
  await container?.stop();
});

/** A fresh key prefix per test, so tests never see each other's jobs. */
function freshPrefix(): string {
  prefixCounter += 1;
  return `spike${prefixCounter}`;
}

function connection(): Redis {
  // Workers use blocking commands, which BullMQ requires to retry forever.
  const client = new Redis(redisUrl, { maxRetriesPerRequest: null });
  closers.push(() => Promise.resolve(client.disconnect()));
  return client;
}

function queue(prefix: string): Queue<SpikeData> {
  const q = new Queue<SpikeData>("task-runs", { connection: connection(), prefix });
  closers.push(() => q.close());
  return q;
}

function worker(
  prefix: string,
  processor: (job: Job<SpikeData>, token?: string) => Promise<unknown>,
  options: { autorun?: boolean; concurrency?: number } = {},
): Worker<SpikeData> {
  const w = new Worker<SpikeData>("task-runs", processor, {
    connection: connection(),
    prefix,
    autorun: options.autorun ?? true,
    concurrency: options.concurrency ?? 1,
  });
  closers.push(() => w.close(true));
  return w;
}

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  while (!(await condition())) {
    if (Date.now() - started > timeoutMs) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("BullMQ 6.7 behaviour relied on by the BullMQ engine (research R11)", () => {
  it("ignores a second add with the same custom jobId", async () => {
    const q = queue(freshPrefix());
    await q.add("run", { value: "first" }, { jobId: "run1-a1", delay: 60_000 });
    await q.add("run", { value: "second" }, { jobId: "run1-a1", delay: 60_000 });

    const job = await q.getJob("run1-a1");
    expect(job?.data.value).toBe("first");
    expect(await q.getDelayedCount()).toBe(1);
  });

  it("reports delayed, waiting and active states through getJob + getState", async () => {
    const prefix = freshPrefix();
    const q = queue(prefix);
    await q.add("run", { value: "d" }, { jobId: "delayed-a1", delay: 60_000 });
    await q.add("run", { value: "w" }, { jobId: "waiting-a1" });
    expect(await (await q.getJob("delayed-a1"))?.getState()).toBe("delayed");
    expect(await (await q.getJob("waiting-a1"))?.getState()).toBe("waiting");

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    worker(prefix, async (job) => {
      if (job.id === "waiting-a1") await gate;
    });
    await until(async () => (await (await q.getJob("waiting-a1"))?.getState()) === "active");
    release();
    expect(await q.getJob("unknown-a1")).toBeUndefined();
  });

  it("removes a delayed job, and refuses to remove an active (locked) one", async () => {
    const prefix = freshPrefix();
    const q = queue(prefix);
    await q.add("run", { value: "x" }, { jobId: "gone-a1", delay: 60_000 });
    await (await q.getJob("gone-a1"))?.remove();
    expect(await q.getJob("gone-a1")).toBeUndefined();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    worker(prefix, () => gate);
    await q.add("run", { value: "y" }, { jobId: "busy-a1" });
    await until(async () => (await (await q.getJob("busy-a1"))?.getState()) === "active");
    await expect((await q.getJob("busy-a1"))!.remove()).rejects.toThrow();
    release();
  });

  it("re-runs the same job id later after moveToDelayed + DelayedError, without failing it", async () => {
    const prefix = freshPrefix();
    const q = queue(prefix);
    const calls: { id: string | undefined; at: number }[] = [];
    const done = new Promise<void>((resolve) => {
      const w = worker(prefix, async (job, token) => {
        calls.push({ id: job.id, at: Date.now() });
        if (calls.length === 1) {
          await job.moveToDelayed(Date.now() + 500, token);
          throw new DelayedError();
        }
        return "ok";
      });
      w.on("completed", () => resolve());
    });
    await q.add(
      "run",
      { value: "z" },
      { jobId: "again-a1", attempts: 1, removeOnComplete: true, removeOnFail: true },
    );

    await done;
    expect(calls.map((c) => c.id)).toEqual(["again-a1", "again-a1"]);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(450);
    expect(await q.getFailedCount()).toBe(0);
  });

  it("does not consume with autorun: false until run() is called", async () => {
    const prefix = freshPrefix();
    const q = queue(prefix);
    let processed = 0;
    const w = worker(
      prefix,
      () => {
        processed += 1;
        return Promise.resolve();
      },
      { autorun: false },
    );
    await q.add("run", { value: "a" }, { jobId: "later-a1" });
    await sleep(500);
    expect(processed).toBe(0);

    void w.run();
    await until(() => processed === 1);
  });

  it("close() waits for an active job; close(true) returns without waiting", async () => {
    const prefix = freshPrefix();
    const q = queue(prefix);
    let finished = false;
    const graceful = worker(prefix, async () => {
      await sleep(800);
      finished = true;
    });
    await q.add("run", { value: "g" }, { jobId: "graceful-a1" });
    await until(async () => (await (await q.getJob("graceful-a1"))?.getState()) === "active");
    await graceful.close();
    expect(finished).toBe(true);

    const prefix2 = freshPrefix();
    const q2 = queue(prefix2);
    const forced = worker(prefix2, () => new Promise(() => undefined));
    await q2.add("run", { value: "f" }, { jobId: "forced-a1" });
    await until(async () => (await (await q2.getJob("forced-a1"))?.getState()) === "active");
    const started = Date.now();
    await forced.close(true);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
