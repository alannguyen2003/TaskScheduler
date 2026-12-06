// 004 T083: the wrapper keeps every FileStore obligation of the store it wraps.
import { describe, expect, it } from "vitest";
import { BlockOnceFileStore } from "./block-once-file-store.js";
import { describeFileStoreContract } from "./file-store.contract.js";
import { InMemoryFileStore } from "./in-memory-file-store.js";

/** A location no contract case reads, so the wrapper only delegates. */
const neverRead = { area: "uploads", relativePath: "upl_never-read" } as const;

describeFileStoreContract({ describe, it, expect }, "BlockOnceFileStore over InMemoryFileStore", {
  make: (files) => new BlockOnceFileStore(new InMemoryFileStore(files), neverRead),
  makeBlocking: () =>
    new BlockOnceFileStore(
      new InMemoryFileStore({ "files/blocking.bin": new Uint8Array(1) }, { blockUntilAbort: true }),
      neverRead,
    ),
});
