import { describe, expect, it } from "vitest";
import { describeFileRefGeneratorContract } from "./file-ref-generator.contract.js";
import { SequentialFileRefGenerator } from "./sequential-file-ref-generator.js";

describeFileRefGeneratorContract({ describe, it, expect }, "SequentialFileRefGenerator", {
  make: () => new SequentialFileRefGenerator(),
});
