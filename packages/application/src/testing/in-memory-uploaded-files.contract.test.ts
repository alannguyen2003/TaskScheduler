import { describe, expect, it } from "vitest";
import { InMemoryUploadedFiles } from "./in-memory-uploaded-files.js";
import { describeUploadedFileRepositoryContract } from "./uploaded-file-repository.contract.js";

describeUploadedFileRepositoryContract({ describe, it, expect }, "InMemoryUploadedFiles", {
  make: () => new InMemoryUploadedFiles(),
});
