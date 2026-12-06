// 004 T072: LocalUploadStore over a real upload area (U1–U3, research R12).
import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describeUploadStoreContract } from "@sta/application/testing";
import { afterAll, describe, expect, it } from "vitest";
import { LocalFileStore } from "./local-file-store.js";
import { LocalUploadStore } from "./local-upload-store.js";

const run = promisify(execFile);
const posix = process.platform !== "win32";
const scratch = mkdtempSync(join(tmpdir(), "sta-local-upload-store-"));

/** Committed files are read-only; Windows refuses to delete those, so make them writable first. */
function removeTree(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true }))
    if (entry.isFile()) chmodSync(join(entry.parentPath, entry.name), 0o644);
  rmSync(dir, { recursive: true, force: true });
}
afterAll(() => removeTree(scratch));

let counter = 0;
let temps = 0;

function makeArea() {
  counter += 1;
  const uploads = join(scratch, `case-${counter}`, "uploads");
  const incoming = join(uploads, ".incoming");
  mkdirSync(incoming, { recursive: true });
  const store = new LocalUploadStore({ uploadsDir: uploads });
  const files = new LocalFileStore({ filesDir: join(scratch, `case-${counter}`), uploadsDir: uploads });
  const addTemp = (content: Uint8Array | string): string => {
    temps += 1;
    const tempId = `multer-${temps.toString(16).padStart(8, "0")}`;
    writeFileSync(join(incoming, tempId), content);
    return tempId;
  };
  return { uploads, incoming, store, files, addTemp };
}

const ref = (n: number): string => `upl_${n.toString(16).padStart(32, "0")}`;

describeUploadStoreContract({ describe, it, expect }, "LocalUploadStore", {
  make: () => {
    const { store, files, addTemp, incoming } = makeArea();
    return Promise.resolve({
      store,
      files,
      addTemp: (content) => Promise.resolve(addTemp(content)),
      tempExists: (tempId) => Promise.resolve(existsSync(join(incoming, tempId))),
    });
  },
});

describe("LocalUploadStore", () => {
  it.runIf(posix)("a committed file is mode 0444", async () => {
    const { store, uploads, addTemp } = makeArea();

    await store.commit(addTemp("a,b\n1,2\n"), ref(1));

    expect(statSync(join(uploads, ref(1))).mode & 0o777).toBe(0o444);
  });

  it("a committed file is read-only on every platform", async () => {
    const { store, uploads, addTemp } = makeArea();

    await store.commit(addTemp("a,b\n1,2\n"), ref(2));

    expect(statSync(join(uploads, ref(2))).mode & 0o222).toBe(0);
  });

  it("the SHA-256 equals sha256sum's", async (context) => {
    const { store, uploads, addTemp } = makeArea();
    const content = Buffer.alloc(300_000, "Nguyễn Văn A,150000\n");

    const { sha256 } = await store.commit(addTemp(content), ref(3));

    let output: string;
    try {
      output = (await run("sha256sum", [join(uploads, ref(3))])).stdout;
    } catch {
      context.skip(); // no sha256sum on this machine
      return;
    }
    // GNU sha256sum prefixes its line with a backslash when the path holds one (Windows).
    expect(sha256).toBe(/[0-9a-f]{64}/.exec(output)?.[0]);
  });

  it("U3: a tempId with / or .. and a ref that is not a FileRef reject, leaving the area unchanged", async () => {
    const { store, uploads, incoming, addTemp } = makeArea();
    const tempId = addTemp("x");
    writeFileSync(join(uploads, "..", "outside.txt"), "outside");

    for (const [bad, target] of [
      ["../../outside.txt", ref(4)],
      [`../.incoming/${tempId}`, ref(4)],
      ["..", ref(4)],
      [tempId, "../escaped"],
      [tempId, `${ref(4)}.csv`],
    ] as const)
      await expect(store.commit(bad, target)).rejects.toThrow();

    expect(readdirSync(uploads).sort()).toEqual([".incoming"]);
    expect(readdirSync(incoming)).toEqual([tempId]);
    expect(existsSync(join(uploads, "..", "outside.txt"))).toBe(true);
  });

  it("discard and remove never reject on missing files, nor on names that are not allowed", async () => {
    const { store } = makeArea();

    await expect(store.discard(["missing", "../../etc/passwd", ""])).resolves.toBeUndefined();
    await expect(store.remove([ref(5), "not-a-ref", "../x"])).resolves.toBeUndefined();
  });

  it("remove deletes a read-only committed file", async () => {
    const { store, uploads, addTemp } = makeArea();
    await store.commit(addTemp("x"), ref(6));

    await store.remove([ref(6)]);

    expect(existsSync(join(uploads, ref(6)))).toBe(false);
  });
});
