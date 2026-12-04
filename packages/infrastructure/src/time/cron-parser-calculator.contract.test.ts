// 002 T032 — the real cron adapter answers the shared fixture table exactly like the stub.
import { describeCronCalculatorContract } from "@sta/application/testing";
import { describe, expect, it } from "vitest";
import { CronParserCalculator } from "./cron-parser-calculator.js";

describeCronCalculatorContract(
  { describe, it, expect },
  "CronParserCalculator",
  () => new CronParserCalculator(),
);
