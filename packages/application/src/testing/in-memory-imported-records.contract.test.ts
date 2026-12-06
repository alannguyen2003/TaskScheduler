import { describe, expect, it } from "vitest";
import { describeImportedRecordRepositoryContract } from "./imported-record-repository.contract.js";
import { InMemoryImportedRecords } from "./in-memory-imported-records.js";

let runs = 0;

describeImportedRecordRepositoryContract({ describe, it, expect }, "InMemoryImportedRecords", {
  make: () => new InMemoryImportedRecords(),
  newRun: () => {
    runs += 1;
    return Promise.resolve(`0193a3f2-0000-7000-8000-${runs.toString(16).padStart(12, "0")}`);
  },
});
