// 004 T018/T030: LocalFileStore against a real file system with two areas (FR-039, research R5, R6).
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  openSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FileStoreError, type FileLocation } from "@sta/application";
import { describeFileStoreContract } from "@sta/application/testing";
import { afterAll, describe, expect, it } from "vitest";
import { LocalFileStore } from "./local-file-store.js";

const scratch = mkdtempSync(join(tmpdir(), "sta-local-file-store-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let counter = 0;

/** A fresh root holding `files/`, `uploads/` and an `outside/` directory next to them. */
function makeAreas(): { files: string; uploads: string; outside: string } {
  counter += 1;
  const root = join(scratch, `case-${counter}`);
  const areas = {
    files: join(root, "files"),
    uploads: join(root, "uploads"),
    outside: join(root, "outside"),
  };
  for (const dir of Object.values(areas)) mkdirSync(dir, { recursive: true });
  return areas;
}

function write(path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** A directory link: a junction on Windows, which needs no privilege, a symlink elsewhere. */
function linkDir(target: string, path: string): void {
  symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");
}

function probe(link: (target: string, path: string) => void, target: string): boolean {
  const path = join(scratch, `probe-${Math.random().toString(36).slice(2)}`);
  try {
    link(target, path);
    rmSync(path);
    return true;
  } catch {
    return false;
  }
}

/** File links need a privilege on Windows; those cases are skipped where the OS refuses. */
const probeTarget = join(scratch, "probe-target.txt");
writeFileSync(probeTarget, "");
const canLinkFiles = probe((target, path) => symlinkSync(target, path, "file"), probeTarget);
const canLinkDirs = probe(linkDir, scratch);

/** Permission bits do not restrict root, and Windows ignores POSIX modes. */
const canRestrictReads = process.platform !== "win32" && process.getuid?.() !== 0;

describeFileStoreContract({ describe, it, expect }, "LocalFileStore", {
  make: (files) => {
    const areas = makeAreas();
    for (const [key, content] of Object.entries(files)) {
      const slash = key.indexOf("/");
      const area = key.slice(0, slash) === "uploads" ? areas.uploads : areas.files;
      write(join(area, key.slice(slash + 1)), content);
    }
    return new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads });
  },
});

describe("LocalFileStore.readBytes sandbox (FR-039)", () => {
  const signal = new AbortController().signal;
  const limit = { maxBytes: 1024 };

  async function reasonOf(store: LocalFileStore, location: FileLocation): Promise<string | undefined> {
    try {
      await store.readBytes(location, limit, signal);
      return undefined;
    } catch (error) {
      expect(error).toBeInstanceOf(FileStoreError);
      return (error as FileStoreError).reason;
    }
  }

  it.each([
    "/etc/passwd",
    "\\\\server\\share\\x",
    "../outside/secret.txt",
    "a/../../outside/secret.txt",
    "C:/secret.txt",
    "c:secret.txt",
  ])("denies %s, which breaks the path grammar, without reading it", async (relativePath) => {
    const areas = makeAreas();
    write(join(areas.outside, "secret.txt"), "secret");
    const store = new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads });

    expect(await reasonOf(store, { area: "files", relativePath })).toBe("denied");
  });

  it("never reaches one area from the other", async () => {
    const areas = makeAreas();
    write(join(areas.uploads, "upl_1"), "uploaded");
    const store = new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads });

    expect(await reasonOf(store, { area: "files", relativePath: "upl_1" })).toBe("not_found");
    expect(await reasonOf(store, { area: "files", relativePath: "../uploads/upl_1" })).toBe("denied");
  });

  /** Sets up `outside/secret.txt`, returns a check that it was neither read nor changed. */
  function plantSecret(areas: { outside: string }): () => void {
    const secret = join(areas.outside, "secret.txt");
    write(secret, "secret content");
    const before = statSync(secret);
    return () => {
      expect(statSync(secret).atimeMs).toBe(before.atimeMs);
      expect(readFileSync(secret, "utf8")).toBe("secret content");
    };
  }

  it.skipIf(!canLinkFiles)(
    "denies a file link inside the area that points outside, leaving the target untouched",
    async () => {
      const areas = makeAreas();
      const untouched = plantSecret(areas);
      symlinkSync(join(areas.outside, "secret.txt"), join(areas.files, "escape.txt"), "file");
      const store = new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads });

      expect(await reasonOf(store, { area: "files", relativePath: "escape.txt" })).toBe("denied");
      untouched();
    },
  );

  it.skipIf(!canLinkDirs)(
    "denies a directory link inside the area that points outside, leaving the target untouched",
    async () => {
      const areas = makeAreas();
      const untouched = plantSecret(areas);
      linkDir(areas.outside, join(areas.files, "escape-dir"));
      const store = new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads });

      expect(await reasonOf(store, { area: "files", relativePath: "escape-dir/secret.txt" })).toBe("denied");
      expect(await reasonOf(store, { area: "uploads", relativePath: "../files/escape-dir/secret.txt" })).toBe(
        "denied",
      );
      untouched();
    },
  );

  it.skipIf(!canLinkFiles)("reads through a file link that stays inside the area", async () => {
    const areas = makeAreas();
    write(join(areas.files, "data/real.txt"), "inside");
    symlinkSync(join(areas.files, "data/real.txt"), join(areas.files, "alias.txt"), "file");
    const store = new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads });

    const read = await store.readBytes({ area: "files", relativePath: "alias.txt" }, limit, signal);
    expect(new TextDecoder().decode(read)).toBe("inside");
  });

  it.skipIf(!canLinkDirs)("reads through a directory link that stays inside the area", async () => {
    const areas = makeAreas();
    write(join(areas.files, "data/real.txt"), "inside");
    linkDir(join(areas.files, "data"), join(areas.files, "alias-dir"));
    const store = new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads });

    const read = await store.readBytes({ area: "files", relativePath: "alias-dir/real.txt" }, limit, signal);
    expect(new TextDecoder().decode(read)).toBe("inside");
  });

  it.skipIf(!canLinkFiles)("treats a dangling link as not_found", async () => {
    const areas = makeAreas();
    symlinkSync(join(areas.files, "gone.txt"), join(areas.files, "dangling.txt"), "file");
    const store = new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads });

    expect(await reasonOf(store, { area: "files", relativePath: "dangling.txt" })).toBe("not_found");
  });

  it.skipIf(!canLinkDirs)(
    "works when the configured area root is itself reached through a link",
    async () => {
      const areas = makeAreas();
      write(join(areas.files, "a.txt"), "via link");
      const linkedRoot = join(dirname(areas.files), "files-link");
      linkDir(areas.files, linkedRoot);
      const store = new LocalFileStore({ filesDir: linkedRoot, uploadsDir: areas.uploads });

      const read = await store.readBytes({ area: "files", relativePath: "a.txt" }, limit, signal);
      expect(new TextDecoder().decode(read)).toBe("via link");
    },
  );

  it.skipIf(!canRestrictReads)("denies a file without read permission", async () => {
    const areas = makeAreas();
    const locked = join(areas.files, "locked.txt");
    write(locked, "locked");
    chmodSync(locked, 0o000);
    const store = new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads });

    try {
      expect(await reasonOf(store, { area: "files", relativePath: "locked.txt" })).toBe("denied");
    } finally {
      chmodSync(locked, 0o600);
    }
  });

  it("can be built before its directories exist (they are checked at startup, research R13)", async () => {
    const missing = join(scratch, "never-created");
    const store = new LocalFileStore({ filesDir: missing, uploadsDir: missing });

    expect(await reasonOf(store, { area: "files", relativePath: "a.txt" })).toBe("io");
  });
});

describe("LocalFileStore.summarize sandbox (FR-039)", () => {
  const options = { encoding: "utf8", previewChars: 500 } as const;

  async function reasonOf(store: LocalFileStore, location: FileLocation): Promise<string | undefined> {
    try {
      await store.summarize(location, options, new AbortController().signal);
      return undefined;
    } catch (error) {
      expect(error).toBeInstanceOf(FileStoreError);
      return (error as FileStoreError).reason;
    }
  }

  function storeFor(areas: { files: string; uploads: string }): LocalFileStore {
    return new LocalFileStore({ filesDir: areas.files, uploadsDir: areas.uploads });
  }

  it.each(["../outside/secret.txt", "/etc/passwd", "C:/secret.txt", "a/../../outside/secret.txt"])(
    "denies %s without reading it",
    async (relativePath) => {
      const areas = makeAreas();
      write(join(areas.outside, "secret.txt"), "secret");

      expect(await reasonOf(storeFor(areas), { area: "files", relativePath })).toBe("denied");
    },
  );

  it("reports a missing file and a directory as not_found", async () => {
    const areas = makeAreas();
    mkdirSync(join(areas.files, "dir"));

    expect(await reasonOf(storeFor(areas), { area: "files", relativePath: "missing.txt" })).toBe("not_found");
    expect(await reasonOf(storeFor(areas), { area: "files", relativePath: "dir" })).toBe("not_found");
  });

  it.skipIf(!canLinkDirs)("denies a link out of the area, leaving the target untouched", async () => {
    const areas = makeAreas();
    const secret = join(areas.outside, "secret.txt");
    write(secret, "secret content");
    const before = statSync(secret);
    linkDir(areas.outside, join(areas.files, "escape-dir"));

    expect(await reasonOf(storeFor(areas), { area: "files", relativePath: "escape-dir/secret.txt" })).toBe(
      "denied",
    );
    expect(statSync(secret).atimeMs).toBe(before.atimeMs);
  });

  it.skipIf(!canLinkFiles)("denies a file link out of the area", async () => {
    const areas = makeAreas();
    write(join(areas.outside, "secret.txt"), "secret content");
    symlinkSync(join(areas.outside, "secret.txt"), join(areas.files, "escape.txt"), "file");

    expect(await reasonOf(storeFor(areas), { area: "files", relativePath: "escape.txt" })).toBe("denied");
  });

  it.skipIf(!canRestrictReads)("denies a file without read permission", async () => {
    const areas = makeAreas();
    const locked = join(areas.files, "locked.txt");
    write(locked, "locked");
    chmodSync(locked, 0o000);

    try {
      expect(await reasonOf(storeFor(areas), { area: "files", relativePath: "locked.txt" })).toBe("denied");
    } finally {
      chmodSync(locked, 0o600);
    }
  });

  it("rejects with the signal's reason when aborted as the read begins", async () => {
    const areas = makeAreas();
    write(join(areas.files, "big.txt"), "x".repeat(4 * 1024 * 1024));
    const controller = new AbortController();
    const reason = new Error("attempt timed out");
    const summary = storeFor(areas).summarize(
      { area: "files", relativePath: "big.txt" },
      options,
      controller.signal,
    );
    controller.abort(reason);

    await expect(summary).rejects.toBe(reason);
  });

  it("SC-005: summarises a 10 MB file in under 10 s without holding it in memory", async () => {
    const areas = makeAreas();
    const path = join(areas.files, "large.txt");
    const line = `${"0123456789".repeat(9)}abcdefghi
`; // 100 bytes
    const chunk = Buffer.from(line.repeat(1000)); // 100 KB
    const hash = createHash("sha256");
    const fd = openSync(path, "w");
    for (let i = 0; i < 100; i += 1) {
      writeSync(fd, chunk);
      hash.update(chunk);
    }
    closeSync(fd);
    const store = storeFor(areas);

    const rssBefore = process.memoryUsage().rss;
    const startedAt = performance.now();
    const summary = await store.summarize(
      { area: "files", relativePath: "large.txt" },
      { encoding: "utf8", previewChars: 50 },
      new AbortController().signal,
    );
    const elapsedMs = performance.now() - startedAt;
    const growth = process.memoryUsage().rss - rssBefore;

    expect(summary).toEqual({
      sizeBytes: 10_000_000,
      lineCount: 100_000,
      sha256: hash.digest("hex"),
      preview: line.slice(0, 50),
    });
    expect(elapsedMs).toBeLessThan(10_000);
    // Generous: streaming keeps one 64 KB chunk; holding the file would add 10 MB or more.
    expect(growth).toBeLessThan(10_000_000);
  });
});
