import { describe, expect, it } from "vitest";
import { describeFileStoreContract } from "./file-store.contract.js";
import { InMemoryFileStore } from "./in-memory-file-store.js";

describeFileStoreContract({ describe, it, expect }, "InMemoryFileStore", {
  make: (files) => new InMemoryFileStore(files),
  makeBlocking: () =>
    new InMemoryFileStore({ "files/blocking.bin": new Uint8Array(1) }, { blockUntilAbort: true }),
});
