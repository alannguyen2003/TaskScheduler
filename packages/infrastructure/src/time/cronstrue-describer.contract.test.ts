// 005 T030 — the cronstrue adapter honours the CronDescriber contract.
import { describeCronDescriberContract } from "@sta/application/testing";
import { describe, expect, it } from "vitest";
import { CronstrueDescriber } from "./cronstrue-describer.js";

describeCronDescriberContract({ describe, it, expect }, "CronstrueDescriber", () => new CronstrueDescriber());
