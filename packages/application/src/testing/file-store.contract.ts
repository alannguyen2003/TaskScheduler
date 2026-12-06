import type { FileReadEncoding } from "@sta/domain";
import {
  FileStoreError,
  type FileArea,
  type FileLocation,
  type FileStore,
  type FileSummary,
} from "../ports/file-store.js";
import type { TestApi } from "./test-api.js";

/** Files keyed `"<area>/<relative path>"`, e.g. `"files/reports/a.csv"`. */
export type FileStoreFiles = Readonly<Record<string, Uint8Array>>;

export interface FileStoreHarness {
  /** A store whose two areas hold exactly `files`. */
  readonly make: (files: FileStoreFiles) => FileStore | Promise<FileStore>;
  /**
   * A store whose reads of `files/blocking.bin` never finish until their signal aborts (F4). Omit
   * it when the implementation cannot block on demand; F4 is then checked with a signal that is
   * already aborted only.
   */
  readonly makeBlocking?: () => FileStore | Promise<FileStore>;
}

const encoder = new TextEncoder();
const bytes = (text: string): Uint8Array => encoder.encode(text);
const NO_LIMIT = { maxBytes: 1024 * 1024 };

function at(area: FileArea, relativePath: string): FileLocation {
  return { area, relativePath };
}

/** Whether `promise` settles before `ms` elapse (timers only: application code never reads the clock). */
function within(promise: Promise<unknown>, ms: number): Promise<"settled" | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), ms)));
  const settled = promise.then(
    () => "settled" as const,
    () => "settled" as const,
  );
  return Promise.race([settled, late]).finally(() => clearTimeout(timer));
}

/** The rejection of `promise`, or `undefined` when it resolves. */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

/**
 * `FileStore` obligations every implementation shares (specs/004-task-handlers contracts/ports.md):
 * F2, F4, F5 and the `too_large` limit for `readBytes`; F2, F3 and F4 for `summarize`. F1 (sandboxing) needs a real file
 * system and is covered by `LocalFileStore`'s integration test (FR-039).
 */
export function describeFileStoreContract(t: TestApi, label: string, harness: FileStoreHarness): void {
  const expectFailure = async (promise: Promise<unknown>, reason: string): Promise<void> => {
    const error = await rejectionOf(promise);
    t.expect(error instanceof FileStoreError).toBe(true);
    t.expect((error as FileStoreError).reason).toBe(reason);
    // F5: the message is the reason only, never a path or content.
    t.expect((error as FileStoreError).message).toBe(reason);
  };

  t.describe(`FileStore contract (readBytes): ${label}`, () => {
    t.it("returns the whole file, from the area it was asked for", async () => {
      const store = await harness.make({
        "files/reports/a.csv": bytes("id,name\n1,Ada\n"),
        "uploads/upl_1": bytes("uploaded"),
      });
      const signal = new AbortController().signal;

      const read = await store.readBytes(at("files", "reports/a.csv"), NO_LIMIT, signal);
      const uploaded = await store.readBytes(at("uploads", "upl_1"), NO_LIMIT, signal);

      t.expect(Array.from(read)).toEqual(Array.from(bytes("id,name\n1,Ada\n")));
      t.expect(Array.from(uploaded)).toEqual(Array.from(bytes("uploaded")));
    });

    t.it("reads an empty file as zero bytes", async () => {
      const store = await harness.make({ "files/empty.txt": new Uint8Array(0) });

      const read = await store.readBytes(at("files", "empty.txt"), NO_LIMIT, new AbortController().signal);

      t.expect(read.byteLength).toBe(0);
    });

    t.it("F2: a missing file is not_found, also when it exists only in the other area", async () => {
      const store = await harness.make({ "uploads/only-here.txt": bytes("x") });
      const signal = new AbortController().signal;

      await expectFailure(store.readBytes(at("files", "missing.txt"), NO_LIMIT, signal), "not_found");
      await expectFailure(store.readBytes(at("files", "only-here.txt"), NO_LIMIT, signal), "not_found");
    });

    t.it("F2: a directory is not_found", async () => {
      const store = await harness.make({ "files/dir/inner.txt": bytes("x") });

      await expectFailure(
        store.readBytes(at("files", "dir"), NO_LIMIT, new AbortController().signal),
        "not_found",
      );
    });

    t.it(
      "rejects too_large when the size exceeds maxBytes, and reads a file of exactly maxBytes",
      async () => {
        const store = await harness.make({ "files/ten.bin": bytes("0123456789") });
        const signal = new AbortController().signal;

        await expectFailure(store.readBytes(at("files", "ten.bin"), { maxBytes: 9 }, signal), "too_large");
        const read = await store.readBytes(at("files", "ten.bin"), { maxBytes: 10 }, signal);
        t.expect(read.byteLength).toBe(10);
      },
    );

    t.it("F4: an already aborted signal rejects with the signal's reason", async () => {
      const store = await harness.make({ "files/a.txt": bytes("x") });
      const controller = new AbortController();
      const reason = new Error("attempt timed out");
      controller.abort(reason);

      t.expect(await rejectionOf(store.readBytes(at("files", "a.txt"), NO_LIMIT, controller.signal))).toBe(
        reason,
      );
    });

    const { makeBlocking } = harness;
    if (makeBlocking) {
      t.it("F4: aborting a read in progress rejects with the signal's reason within 1 s", async () => {
        const store = await makeBlocking();
        const controller = new AbortController();
        const reason = new Error("attempt timed out");
        const read = rejectionOf(store.readBytes(at("files", "blocking.bin"), NO_LIMIT, controller.signal));

        await new Promise((resolve) => setTimeout(resolve, 20));
        controller.abort(reason);

        t.expect(await within(read, 1000)).toBe("settled");
        t.expect(await read).toBe(reason);
      });
    }
  });

  t.describe(`FileStore contract (summarize): ${label}`, () => {
    for (const fixture of SUMMARY_FIXTURES) {
      t.it(`F3: ${fixture.name}`, async () => {
        const store = await harness.make({ [`files/${fixture.path}`]: fixture.bytes });

        const summary = await store.summarize(
          at("files", fixture.path),
          { encoding: fixture.encoding, previewChars: fixture.previewChars },
          new AbortController().signal,
        );

        t.expect(summary).toEqual(fixture.expected);
      });
    }

    t.it("F3: reads the upload area as well", async () => {
      const store = await harness.make({ "uploads/upl_1": bytes("a\nb\n") });

      const summary = await store.summarize(
        at("uploads", "upl_1"),
        { encoding: "utf8", previewChars: 500 },
        new AbortController().signal,
      );

      t.expect(summary).toMatchObject({ sizeBytes: 4, lineCount: 2, preview: "a\nb\n" });
    });

    t.it("F2: a missing file or a directory is not_found", async () => {
      const store = await harness.make({ "files/dir/inner.txt": bytes("x") });
      const options = { encoding: "utf8", previewChars: 500 } as const;
      const signal = new AbortController().signal;

      await expectFailure(store.summarize(at("files", "missing.txt"), options, signal), "not_found");
      await expectFailure(store.summarize(at("files", "dir"), options, signal), "not_found");
    });

    t.it("F4: an already aborted signal rejects with the signal's reason", async () => {
      const store = await harness.make({ "files/a.txt": bytes("x") });
      const controller = new AbortController();
      const reason = new Error("attempt timed out");
      controller.abort(reason);

      const failure = await rejectionOf(
        store.summarize(at("files", "a.txt"), { encoding: "utf8", previewChars: 500 }, controller.signal),
      );

      t.expect(failure).toBe(reason);
    });

    const { makeBlocking } = harness;
    if (makeBlocking) {
      t.it("F4: aborting a summary in progress rejects with the signal's reason within 1 s", async () => {
        const store = await makeBlocking();
        const controller = new AbortController();
        const reason = new Error("attempt timed out");
        const summary = rejectionOf(
          store.summarize(
            at("files", "blocking.bin"),
            { encoding: "utf8", previewChars: 500 },
            controller.signal,
          ),
        );

        await new Promise((resolve) => setTimeout(resolve, 20));
        controller.abort(reason);

        t.expect(await within(summary, 1000)).toBe("settled");
        t.expect(await summary).toBe(reason);
      });
    }
  });
}

interface SummaryFixture {
  readonly name: string;
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly encoding: FileReadEncoding;
  readonly previewChars: number;
  readonly expected: FileSummary;
}

const utf16le = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    out[i * 2] = unit & 0xff;
    out[i * 2 + 1] = unit >> 8;
  }
  return out;
};

/** Known bytes with their SHA-256 computed independently (Node `crypto`), per research R6. */
const SUMMARY_FIXTURES: readonly SummaryFixture[] = [
  {
    name: "an empty file has 0 lines, an empty preview and the empty-input hash",
    path: "empty.txt",
    bytes: new Uint8Array(0),
    encoding: "utf8",
    previewChars: 500,
    expected: {
      sizeBytes: 0,
      lineCount: 0,
      sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      preview: "",
    },
  },
  {
    name: "a 3-line UTF-8 file without a final line break",
    path: "three.txt",
    bytes: bytes("line one\nline two\nline three"),
    encoding: "utf8",
    previewChars: 500,
    expected: {
      sizeBytes: 28,
      lineCount: 3,
      sha256: "26a5cd654e540e91433a2f237e2709743fc4753e764deb74ed37299c2f338ece",
      preview: "line one\nline two\nline three",
    },
  },
  {
    name: "a latin1 file decodes 0xE9 as é",
    path: "latin1.txt",
    bytes: Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x0a, 0x6e, 0x6f, 0xeb, 0x6c]),
    encoding: "latin1",
    previewChars: 500,
    expected: {
      sizeBytes: 9,
      lineCount: 2,
      sha256: "2ddd30d031be7b893151b4fcf893203f097b485c66160252a31cfbd7b57c3016",
      preview: "café\nnoël",
    },
  },
  {
    name: "invalid UTF-8, including a truncated final sequence, becomes U+FFFD",
    path: "bad.txt",
    bytes: Uint8Array.from([0x61, 0xff, 0x62, 0xc3]),
    encoding: "utf8",
    previewChars: 500,
    expected: {
      sizeBytes: 4,
      lineCount: 1,
      sha256: "d8c9b20b29b3b6220de7bf4ae2b229fef4909f4bb4764b8bbba69903b4375fab",
      preview: "a\uFFFDb\uFFFD",
    },
  },
  {
    name: "a utf16le file counts lines in characters, not bytes",
    path: "utf16.txt",
    bytes: utf16le("hi\nthere 😀"),
    encoding: "utf16le",
    previewChars: 500,
    expected: {
      sizeBytes: 22,
      lineCount: 2,
      sha256: "1e1d0337f434bbfe94364305957500c3c9faf53ec5a4bd8b1cd847fb6524dfa3",
      preview: "hi\nthere 😀",
    },
  },
  {
    name: "ascii masks the high bit, as Node does",
    path: "ascii.txt",
    bytes: Uint8Array.from([0x63, 0xe9, 0x0a]),
    encoding: "ascii",
    previewChars: 500,
    expected: {
      sizeBytes: 3,
      lineCount: 1,
      sha256: "ac988cb53fe89776c4e06260edc3d6aaf66c175caf5ca96504ccd988f5d9107d",
      preview: "ci\n",
    },
  },
  {
    name: "previewChars 10 on a long file keeps exactly 10 characters but hashes every byte",
    path: "long.txt",
    bytes: bytes("0123456789".repeat(1000)),
    encoding: "utf8",
    previewChars: 10,
    expected: {
      sizeBytes: 10_000,
      lineCount: 1,
      sha256: "4c207598af7a20db0e3334dd044399a40e467cb81b37f7ba05a4f76dcbd8fd59",
      preview: "0123456789",
    },
  },
];
