import type { JsonObject } from "@sta/domain";
import { ImportParseError, type ImportParser } from "../ports/import-parser.js";
import type { TestApi } from "./test-api.js";

const MARKER = "S3CRET-ROW-VALUE";

/** The inputs the suite uses, so a scripted parser can be told what to answer. */
export const IMPORT_PARSER_FIXTURES = Object.freeze({
  csv: {
    text: `name,amount\nAn,1\n"${MARKER}, Jr.",2\n`,
    rows: [
      { name: "An", amount: "1" },
      { name: `${MARKER}, Jr.`, amount: "2" },
    ] as JsonObject[],
  },
  json: {
    text: `[{"id":1,"tags":["a"]},{"id":2,"name":"${MARKER}","nested":{"ok":true}}]`,
    rows: [
      { id: 1, tags: ["a"] },
      { id: 2, name: MARKER, nested: { ok: true } },
    ] as JsonObject[],
  },
  invalidCsv: { text: `name,amount\nAn,1\n${MARKER},2,3\n` },
  invalidJson: { text: `[{"name":"${MARKER}"` },
  marker: MARKER,
});

export interface ImportParserHarness {
  /** A parser that handles the fixtures above (a real one, or one scripted with them). */
  readonly make: () => ImportParser;
  /** A parser whose `parse` never finishes until its signal aborts (P4). */
  readonly makeBlocking: () => ImportParser;
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const signal = (): AbortSignal => new AbortController().signal;

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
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

/** specs/004-task-handlers/contracts/ports.md#importparser (P1–P4, research R7). */
export function describeImportParserContract(t: TestApi, label: string, harness: ImportParserHarness): void {
  const { csv, json, invalidCsv, invalidJson } = IMPORT_PARSER_FIXTURES;

  t.describe(`ImportParser contract: ${label}`, () => {
    t.it("P1: a valid CSV resolves to its rows in order", async () => {
      t.expect(await harness.make().parse(encode(csv.text), "csv", signal())).toEqual(csv.rows);
    });

    t.it("P1: a valid JSON array resolves to its objects in order, types kept", async () => {
      t.expect(await harness.make().parse(encode(json.text), "json", signal())).toEqual(json.rows);
    });

    t.it("P2: invalid input rejects with ImportParseError whose reason quotes no input", async () => {
      for (const [text, format] of [
        [invalidCsv.text, "csv"],
        [invalidJson.text, "json"],
      ] as const) {
        const error = await rejectionOf(harness.make().parse(encode(text), format, signal()));
        t.expect(error instanceof ImportParseError).toBe(true);
        const failure = error as ImportParseError;
        t.expect(failure.reason.length > 0).toBe(true);
        t.expect(failure.reason.includes(MARKER)).toBe(false);
        t.expect(failure.message.includes(MARKER)).toBe(false);
      }
    });

    t.it('P3: an empty input rejects with the reason "file is empty", in either format', async () => {
      for (const format of ["csv", "json"] as const) {
        const error = await rejectionOf(harness.make().parse(new Uint8Array(0), format, signal()));
        t.expect(error instanceof ImportParseError).toBe(true);
        t.expect((error as ImportParseError).reason).toBe("file is empty");
      }
    });

    t.it("P4: an already aborted signal rejects with its reason", async () => {
      const controller = new AbortController();
      const reason = new Error("attempt timed out");
      controller.abort(reason);

      t.expect(await rejectionOf(harness.make().parse(encode(csv.text), "csv", controller.signal))).toBe(
        reason,
      );
    });

    t.it("P4: aborting a parse in progress rejects with the signal's reason within 1 s", async () => {
      const controller = new AbortController();
      const reason = new Error("attempt timed out");
      const parsing = rejectionOf(harness.makeBlocking().parse(encode(csv.text), "csv", controller.signal));

      await new Promise((resolve) => setTimeout(resolve, 20));
      controller.abort(reason);

      t.expect(await within(parsing, 1000)).toBe("settled");
      t.expect(await parsing).toBe(reason);
    });
  });
}
