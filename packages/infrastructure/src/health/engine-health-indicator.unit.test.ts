// 003 T091 — the readiness check named `engine` delegates to the active engine.
import { describe, expect, it } from "vitest";
import type { SchedulerEngine } from "@sta/application";
import { engineHealthIndicator } from "./engine-health-indicator.js";

function engineWith(check: SchedulerEngine["check"]): SchedulerEngine {
  return {
    name: "db",
    scheduleRun: () => Promise.resolve(),
    unscheduleRun: () => Promise.resolve(),
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(),
    check,
  };
}

describe("engineHealthIndicator", () => {
  it("is named engine and passes the signal to the engine's check", async () => {
    const signals: AbortSignal[] = [];
    const indicator = engineHealthIndicator(
      engineWith((signal) => {
        signals.push(signal);
        return Promise.resolve();
      }),
    );
    const signal = new AbortController().signal;

    await indicator.check(signal);

    expect(indicator.name).toBe("engine");
    expect(signals).toEqual([signal]);
  });

  it("fails when the engine's check fails", async () => {
    const indicator = engineHealthIndicator(engineWith(() => Promise.reject(new Error("redis down"))));

    await expect(indicator.check(new AbortController().signal)).rejects.toThrow("redis down");
  });
});
