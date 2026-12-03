import { describe, expect, it } from "vitest";
import { describeClockContract } from "./clock.contract.js";
import { FakeClock } from "./fake-clock.js";

describeClockContract({ describe, it, expect }, "FakeClock", () => {
  const clock = new FakeClock();
  return { clock, advance: (ms) => clock.advance(ms) };
});
