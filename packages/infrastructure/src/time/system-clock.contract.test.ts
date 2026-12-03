import { describeClockContract } from "@sta/application/testing";
import { describe, expect, it } from "vitest";
import { SystemClock } from "./system-clock.js";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describeClockContract({ describe, it, expect }, "SystemClock", () => ({
  clock: new SystemClock(),
  advance: sleep,
}));
