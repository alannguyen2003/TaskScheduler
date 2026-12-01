import { describe, expect, it } from "vitest";
import { FakeClock } from "./fake-clock.js";

describe("FakeClock", () => {
  it("starts at the given instant and can be set", () => {
    const clock = new FakeClock("2026-03-01T10:00:00.000Z");
    expect(clock.now().toISOString()).toBe("2026-03-01T10:00:00.000Z");

    clock.set("2026-03-02T00:00:00.000Z");
    expect(clock.now().toISOString()).toBe("2026-03-02T00:00:00.000Z");
  });

  it("does not move on its own", async () => {
    const clock = new FakeClock("2026-03-01T10:00:00.000Z");
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(clock.now().toISOString()).toBe("2026-03-01T10:00:00.000Z");
  });

  it("resolves due delays in due-time order when advanced, and keeps later ones pending", async () => {
    const clock = new FakeClock();
    const order: string[] = [];
    void clock.delay(300).then(() => order.push("300"));
    void clock.delay(100).then(() => order.push("100"));
    void clock.delay(200).then(() => order.push("200"));

    await clock.advance(250);
    expect(order).toEqual(["100", "200"]);
    expect(clock.pendingTimers()).toBe(1);

    await clock.advance(50);
    expect(order).toEqual(["100", "200", "300"]);
    expect(clock.pendingTimers()).toBe(0);
  });

  it("reports the due time as 'now' inside a resolved delay's continuation", async () => {
    const clock = new FakeClock("2026-03-01T00:00:00.000Z");
    let seenAt = "";
    void clock.delay(1_000).then(() => {
      seenAt = clock.now().toISOString();
    });

    await clock.advance(5_000);

    expect(seenAt).toBe("2026-03-01T00:00:01.000Z");
    expect(clock.now().toISOString()).toBe("2026-03-01T00:00:05.000Z");
  });

  it("drops an aborted delay from the pending timers", async () => {
    const clock = new FakeClock();
    const controller = new AbortController();
    const pending = clock.delay(1_000, controller.signal);

    controller.abort(new Error("gone"));

    await expect(pending).rejects.toThrow("gone");
    expect(clock.pendingTimers()).toBe(0);
  });
});
