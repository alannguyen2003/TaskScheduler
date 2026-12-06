import { describe, expect, it } from "vitest";
import { BlockOnceFileStore } from "./block-once-file-store.js";
import { InMemoryFileStore } from "./in-memory-file-store.js";

const bytes = (text: string) => new TextEncoder().encode(text);
const last = { area: "uploads", relativePath: "upl_last" } as const;
const first = { area: "files", relativePath: "first.csv" } as const;
const limit = { maxBytes: 1024 };

function make() {
  return new BlockOnceFileStore(
    new InMemoryFileStore({ "files/first.csv": bytes("a\n1\n"), "uploads/upl_last": bytes("b\n2\n") }),
    last,
  );
}

describe("BlockOnceFileStore", () => {
  it("the first read of the chosen file waits for the abort and rejects with its reason", async () => {
    const store = make();
    const controller = new AbortController();
    const reason = new Error("attempt timed out");
    let settled = false;

    const read = store.readBytes(last, limit, controller.signal).finally(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    expect(store.hasBlocked).toBe(true);
    controller.abort(reason);

    await expect(read).rejects.toBe(reason);
  });

  it("later reads of the chosen file, and every read of other files, go through", async () => {
    const store = make();
    const controller = new AbortController();
    const blocked = store.readBytes(last, limit, controller.signal);

    expect(await store.readBytes(first, limit, new AbortController().signal)).toEqual(bytes("a\n1\n"));
    expect(await store.readBytes(last, limit, new AbortController().signal)).toEqual(bytes("b\n2\n"));

    controller.abort(new Error("done"));
    await expect(blocked).rejects.toThrow("done");
  });

  it("does not block before the chosen file is read", async () => {
    const store = make();

    expect(await store.readBytes(first, limit, new AbortController().signal)).toEqual(bytes("a\n1\n"));
    expect(store.hasBlocked).toBe(false);
  });
});
