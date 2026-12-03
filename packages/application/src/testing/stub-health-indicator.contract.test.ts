import { describe, expect, it } from "vitest";
import { describeHealthIndicatorContract } from "./health-indicator.contract.js";
import { StubHealthIndicator } from "./stub-health-indicator.js";

describeHealthIndicatorContract({ describe, it, expect }, "StubHealthIndicator", {
  makeUp: () => new StubHealthIndicator("stub", "up"),
  makeDown: () => new StubHealthIndicator("stub", "down"),
});

describe("StubHealthIndicator in 'hang' mode", () => {
  it("settles only once its signal aborts, with the abort reason", async () => {
    const stub = new StubHealthIndicator("engine", "hang");
    const controller = new AbortController();
    const check = stub.check(controller.signal);

    controller.abort(new Error("timed out"));

    await expect(check).rejects.toThrow("timed out");
  });
});

describe("StubHealthIndicator", () => {
  it("rejects in 'down' mode and counts calls", async () => {
    const stub = new StubHealthIndicator("database", "down");

    await expect(stub.check(new AbortController().signal)).rejects.toThrow("database is down");
    expect(stub.calls).toBe(1);
  });

  it("can switch mode between calls", async () => {
    const stub = new StubHealthIndicator("database", "down");
    stub.mode = "up";

    await expect(stub.check(new AbortController().signal)).resolves.toBeUndefined();
  });
});
