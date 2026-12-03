import { rm, writeFile } from "node:fs/promises";
import type { Clock } from "@sta/application";

export const HEARTBEAT_INTERVAL_MS = 5000;

/** Where the heartbeat goes; the file system in production, memory in tests. */
export interface HeartbeatWriter {
  write(file: string, contents: string): Promise<void>;
  remove(file: string): Promise<void>;
}

export const fileHeartbeatWriter: HeartbeatWriter = {
  write: (file, contents) => writeFile(file, contents, "utf8"),
  remove: (file) => rm(file, { force: true }),
};

/**
 * Proves the worker's event loop is alive (research R10): writes the current epoch ms to a file
 * every 5 s. The container health check (healthcheck.ts) fails when the file gets stale.
 * Its pending timer also keeps the otherwise idle worker process running.
 */
export class Heartbeat {
  #control: AbortController | undefined;
  #loop: Promise<void> | undefined;

  constructor(
    private readonly file: string,
    private readonly clock: Clock,
    private readonly writer: HeartbeatWriter = fileHeartbeatWriter,
  ) {}

  async start(): Promise<void> {
    await this.beat();
    const control = new AbortController();
    this.#control = control;
    this.#loop = this.run(control.signal);
  }

  async stop(): Promise<void> {
    this.#control?.abort();
    await this.#loop;
    await this.writer.remove(this.file);
  }

  private async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await this.clock.delay(HEARTBEAT_INTERVAL_MS, signal);
      } catch {
        return; // aborted by stop()
      }
      await this.beat();
    }
  }

  private beat(): Promise<void> {
    return this.writer.write(this.file, String(this.clock.now().getTime()));
  }
}
