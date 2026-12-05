import { describe, expect, it } from "vitest";
import { describeRandomContract } from "./random.contract.js";
import { SeededRandom } from "./seeded-random.js";

describeRandomContract({ describe, it, expect }, "SeededRandom", { make: () => new SeededRandom(123) });
