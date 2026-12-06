import { describe, expect, it } from "vitest";
import { InMemoryFileStore, InMemoryUploadStore } from "./in-memory-file-store.js";
import { describeUploadStoreContract } from "./upload-store.contract.js";

describeUploadStoreContract({ describe, it, expect }, "InMemoryUploadStore", {
  make: () => {
    const files = new InMemoryFileStore();
    const store = new InMemoryUploadStore(files);
    return Promise.resolve({
      store,
      files,
      addTemp: (content) => Promise.resolve(store.addTemp(content)),
      tempExists: (tempId) => Promise.resolve(store.hasTemp(tempId)),
    });
  },
});
