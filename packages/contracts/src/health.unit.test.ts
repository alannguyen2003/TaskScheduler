import { describe, expect, it } from "vitest";
import { LivenessResponseSchema, ReadinessResponseSchema } from "./health.js";

describe("LivenessResponseSchema", () => {
  it("accepts { status: 'ok' } and nothing else", () => {
    expect(LivenessResponseSchema.safeParse({ status: "ok" }).success).toBe(true);
    expect(LivenessResponseSchema.safeParse({ status: "ready" }).success).toBe(false);
    expect(LivenessResponseSchema.safeParse({ status: "ok", uptime: 1 }).success).toBe(false);
  });
});

describe("ReadinessResponseSchema", () => {
  const ready = { status: "ready", checks: { database: "ok", engine: { name: "bullmq", status: "ok" } } };

  it("accepts the 200 example from the contract", () => {
    expect(ReadinessResponseSchema.safeParse(ready).success).toBe(true);
    expect(
      ReadinessResponseSchema.safeParse({
        ...ready,
        checks: { ...ready.checks, engine: { name: "db", status: "ok" } },
      }).success,
    ).toBe(true);
  });

  it("rejects extra keys at any level", () => {
    expect(ReadinessResponseSchema.safeParse({ ...ready, extra: true }).success).toBe(false);
    expect(
      ReadinessResponseSchema.safeParse({ ...ready, checks: { ...ready.checks, cache: "ok" } }).success,
    ).toBe(false);
  });

  it("rejects an unknown engine name or check status", () => {
    expect(
      ReadinessResponseSchema.safeParse({
        ...ready,
        checks: { ...ready.checks, engine: { name: "kafka", status: "ok" } },
      }).success,
    ).toBe(false);
    expect(
      ReadinessResponseSchema.safeParse({ ...ready, checks: { ...ready.checks, database: "meh" } }).success,
    ).toBe(false);
  });
});
