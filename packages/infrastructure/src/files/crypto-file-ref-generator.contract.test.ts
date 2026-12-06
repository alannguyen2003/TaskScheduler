import { describeFileRefGeneratorContract } from "@sta/application/testing";
import { describe, expect, it } from "vitest";
import { CryptoFileRefGenerator } from "./crypto-file-ref-generator.js";

describeFileRefGeneratorContract({ describe, it, expect }, "CryptoFileRefGenerator", {
  make: () => new CryptoFileRefGenerator(),
});
