import { FileStoreError, type FileStore } from "../ports/file-store.js";
import type { UploadStore } from "../ports/upload-store.js";
import type { TestApi } from "./test-api.js";

/** One store over an empty upload area, with the means to stage temp files as multer would. */
export interface UploadStoreFixture {
  readonly store: UploadStore;
  /** Reads the same upload area (U1). */
  readonly files: FileStore;
  /** Writes a temp file in `.incoming` and returns its `tempId`. */
  readonly addTemp: (content: Uint8Array) => Promise<string>;
  readonly tempExists: (tempId: string) => Promise<boolean>;
}

export interface UploadStoreHarness {
  readonly make: () => Promise<UploadStoreFixture>;
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const signal = (): AbortSignal => new AbortController().signal;
const ref = (n: number): string => `upl_${n.toString(16).padStart(32, "0")}`;

async function sha256Hex(content: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", Uint8Array.from(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error ?? new Error("rejected with nothing");
  }
}

/** specs/004-task-handlers/contracts/ports.md#uploadstore (U1–U3). */
export function describeUploadStoreContract(t: TestApi, label: string, harness: UploadStoreHarness): void {
  const read = (files: FileStore, fileRef: string) =>
    files.readBytes({ area: "uploads", relativePath: fileRef }, { maxBytes: 1024 * 1024 }, signal());

  t.describe(`UploadStore contract: ${label}`, () => {
    t.it(
      "U1: after commit, the file is readable by reference with the temp file's bytes and SHA-256",
      async () => {
        const { store, files, addTemp } = await harness.make();
        const content = encode("name,amount\nNguyễn,1\n");
        const tempId = await addTemp(content);

        const { sha256 } = await store.commit(tempId, ref(1));

        t.expect(sha256).toBe(await sha256Hex(content));
        t.expect(Array.from(await read(files, ref(1)))).toEqual(Array.from(content));
      },
    );

    t.it("U1: an empty file commits too", async () => {
      const { store, files, addTemp } = await harness.make();
      const tempId = await addTemp(new Uint8Array(0));

      t.expect((await store.commit(tempId, ref(2))).sha256).toBe(await sha256Hex(new Uint8Array(0)));
      t.expect((await read(files, ref(2))).byteLength).toBe(0);
    });

    t.it("U2: after commit the temp file is gone", async () => {
      const { store, addTemp, tempExists } = await harness.make();
      const tempId = await addTemp(encode("a"));

      await store.commit(tempId, ref(3));

      t.expect(await tempExists(tempId)).toBe(false);
    });

    t.it("U2: discard deletes temp files and never rejects, even on missing ones", async () => {
      const { store, addTemp, tempExists } = await harness.make();
      const [a, b] = [await addTemp(encode("a")), await addTemp(encode("b"))];

      await store.discard([a, b, "never-existed"]);

      t.expect(await tempExists(a)).toBe(false);
      t.expect(await tempExists(b)).toBe(false);
      await store.discard([a]);
    });

    t.it("U2: remove deletes committed files and never rejects, even on missing ones", async () => {
      const { store, files, addTemp } = await harness.make();
      await store.commit(await addTemp(encode("a")), ref(4));

      await store.remove([ref(4), ref(5)]);

      const error = await rejectionOf(read(files, ref(4)));
      t.expect(error instanceof FileStoreError && error.reason).toBe("not_found");
      await store.remove([ref(4)]);
    });

    t.it("U3: a tempId that is not a plain file name rejects and moves nothing", async () => {
      const { store, files, addTemp, tempExists } = await harness.make();
      const tempId = await addTemp(encode("a"));

      for (const bad of ["", ".", "..", `../${tempId}`, `x/${tempId}`, `x\\${tempId}`, `${tempId}/..`])
        t.expect(await rejectionOf(store.commit(bad, ref(6)))).toBeDefined();

      t.expect(await tempExists(tempId)).toBe(true);
      t.expect(await rejectionOf(read(files, ref(6)))).toBeDefined();
    });

    t.it("U3: a ref that is not a FileRef rejects and moves nothing", async () => {
      const { store, addTemp, tempExists } = await harness.make();
      const tempId = await addTemp(encode("a"));

      for (const bad of ["customers.csv", `../${ref(7)}`, `${ref(7)}/x`, ref(7).toUpperCase(), "upl_123"])
        t.expect(await rejectionOf(store.commit(tempId, bad))).toBeDefined();

      t.expect(await tempExists(tempId)).toBe(true);
    });

    t.it("commit of an unknown temp file rejects", async () => {
      const { store } = await harness.make();

      t.expect(await rejectionOf(store.commit("never-uploaded", ref(8)))).toBeDefined();
    });
  });
}
