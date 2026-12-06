// 005 T028 — the stub honours the CronDescriber contract.
import { describe, expect, it } from "vitest";
import { describeCronDescriberContract } from "./cron-describer.contract.js";
import { StubCronDescriber } from "./stub-cron-describer.js";

describeCronDescriberContract({ describe, it, expect }, "StubCronDescriber", () => new StubCronDescriber());

describe("StubCronDescriber", () => {
  it("answers 'described: <expr>' by default and a scripted text when given", () => {
    const stub = new StubCronDescriber({ "0 8 * * 1-5": "At 08:00, Monday through Friday" });

    expect(stub.describe("*/5 * * * *")).toBe("described: */5 * * * *");
    expect(stub.describe(" 0 8 * * 1-5 ")).toBe("At 08:00, Monday through Friday");
  });
});
