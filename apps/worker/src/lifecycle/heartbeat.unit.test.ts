import { FakeClock } from "@sta/application/testing";
import { describe, expect, it } from "vitest";
import { Heartbeat, HEARTBEAT_INTERVAL_MS, type HeartbeatWriter } from "./heartbeat.js";

function memoryWriter() {
  const files = new Map<string, string>();
  const writer: HeartbeatWriter = {
    write: (file, contents) => {
      files.set(file, contents);
      return Promise.resolve();
    },
    remove: (file) => {
      files.delete(file);
      return Promise.resolve();
    },
  };
  return { files, writer };
}

describe("Heartbeat", () => {
  it("writes the current epoch ms on start and every interval", async () => {
    const clock = new FakeClock("2026-06-01T00:00:00.000Z");
    const { files, writer } = memoryWriter();
    const heartbeat = new Heartbeat("/tmp/hb", clock, writer);

    await heartbeat.start();
    expect(files.get("/tmp/hb")).toBe(String(Date.parse("2026-06-01T00:00:00.000Z")));

    await clock.advance(HEARTBEAT_INTERVAL_MS);
    expect(files.get("/tmp/hb")).toBe(String(Date.parse("2026-06-01T00:00:05.000Z")));

    await clock.advance(HEARTBEAT_INTERVAL_MS);
    expect(files.get("/tmp/hb")).toBe(String(Date.parse("2026-06-01T00:00:10.000Z")));
    await heartbeat.stop();
  });

  it("stops writing and removes the file on stop()", async () => {
    const clock = new FakeClock();
    const { files, writer } = memoryWriter();
    const heartbeat = new Heartbeat("/tmp/hb", clock, writer);
    await heartbeat.start();

    await heartbeat.stop();
    await clock.advance(HEARTBEAT_INTERVAL_MS * 3);

    expect(files.has("/tmp/hb")).toBe(false);
    expect(clock.pendingTimers()).toBe(0);
  });
});
