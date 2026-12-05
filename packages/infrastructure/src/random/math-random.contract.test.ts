import { describeRandomContract } from "@sta/application/testing";
import { describe, expect, it } from "vitest";
import { MathRandom } from "./math-random.js";

describeRandomContract({ describe, it, expect }, "MathRandom", { make: () => new MathRandom() });
