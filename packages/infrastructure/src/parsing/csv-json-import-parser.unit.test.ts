import { ImportParseError } from "@sta/application";
import { describe, expect, it } from "vitest";
import { CsvJsonImportParser } from "./csv-json-import-parser.js";

// 004 T067: every Edge Case and research R7 rule of the CSV and JSON import parser.

const MARKER = "S3CRET";
const parser = new CsvJsonImportParser();
const signal = () => new AbortController().signal;
const bytes = (text: string) => new TextEncoder().encode(text);
const csv = (text: string) => parser.parse(bytes(text), "csv", signal());
const json = (text: string) => parser.parse(bytes(text), "json", signal());

async function failureOf(promise: Promise<unknown>): Promise<ImportParseError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ImportParseError);
    const failure = error as ImportParseError;
    expect(failure.reason).not.toContain(MARKER);
    expect(failure.message).not.toContain(MARKER);
    return failure;
  }
  throw new Error("expected the parse to fail");
}

const problem = (error: ImportParseError) => ({ row: error.row, reason: error.reason });

describe("CsvJsonImportParser: CSV", () => {
  it("a header and 3 rows → 3 objects of strings", async () => {
    expect(await csv("name,amount,active\nAn,1,true\nBinh,2.5,false\nChi,,\n")).toEqual([
      { name: "An", amount: "1", active: "true" },
      { name: "Binh", amount: "2.5", active: "false" },
      { name: "Chi", amount: "", active: "" },
    ]);
  });

  it('quoted values keep commas and line breaks; "" escapes a quote', async () => {
    expect(await csv('name,note\n"Nguyen, An","line 1\nline 2"\nBinh,"say ""hi"""\n')).toEqual([
      { name: "Nguyen, An", note: "line 1\nline 2" },
      { name: "Binh", note: 'say "hi"' },
    ]);
  });

  it("ignores a BOM, skips blank lines, and accepts CRLF, LF and a missing final line break", async () => {
    expect(await csv("\uFEFFname,amount\r\n\r\nAn,1\n\nBinh,2")).toEqual([
      { name: "An", amount: "1" },
      { name: "Binh", amount: "2" },
    ]);
  });

  it("keeps UTF-8 text intact", async () => {
    expect(await csv("tên,thành phố\nNguyễn,Hà Nội\n")).toEqual([{ tên: "Nguyễn", "thành phố": "Hà Nội" }]);
  });

  it("a header-only file → 0 rows", async () => {
    expect(await csv("name,amount\n")).toEqual([]);
  });

  it("an empty header name → header: empty column name", async () => {
    expect(problem(await failureOf(csv(`name,,amount\n${MARKER},1,2\n`)))).toEqual({
      row: null,
      reason: "header: empty column name",
    });
    expect(problem(await failureOf(csv("name,  \nA,1\n")))).toEqual({
      row: null,
      reason: "header: empty column name",
    });
  });

  it("a repeated header name → header: repeated column name", async () => {
    expect(problem(await failureOf(csv(`name,name\n${MARKER},1\n`)))).toEqual({
      row: null,
      reason: "header: repeated column name",
    });
  });

  it("too many or too few values → row N: wrong number of values", async () => {
    expect(problem(await failureOf(csv(`a,b\n1,2\n${MARKER},2,3\n`)))).toEqual({
      row: 2,
      reason: "wrong number of values",
    });
    expect(problem(await failureOf(csv(`a,b\n1,2\n3,4\n${MARKER}\n`)))).toEqual({
      row: 3,
      reason: "wrong number of values",
    });
  });

  it("N counts data rows, so a multi-line quoted value is one row", async () => {
    expect(problem(await failureOf(csv('a,b\n"x\ny\nz",1\n2,3\n4,5,6\n')))).toEqual({
      row: 3,
      reason: "wrong number of values",
    });
  });

  it("an unclosed quote → a fixed reason on the row it opens", async () => {
    expect(problem(await failureOf(csv(`a,b\n1,2\n3,"${MARKER}\n`)))).toEqual({
      row: 2,
      reason: "unclosed quote",
    });
  });

  it("a stray quote → invalid quote", async () => {
    expect(problem(await failureOf(csv(`a,b\n1,${MARKER}"x"\n`)))).toEqual({
      row: 1,
      reason: "invalid quote",
    });
    expect(problem(await failureOf(csv(`a,b\n1,"${MARKER}"x\n`)))).toEqual({
      row: 1,
      reason: "invalid quote",
    });
  });

  it("a broken quote in the header has no row", async () => {
    expect(problem(await failureOf(csv(`"a,b\n1,2\n`)))).toEqual({ row: null, reason: "unclosed quote" });
  });

  it("a file of blank lines only is empty", async () => {
    expect(problem(await failureOf(csv("\n\r\n\n")))).toEqual({ row: null, reason: "file is empty" });
  });

  it("parses a large file split into many slices", async () => {
    const lines = Array.from({ length: 20_000 }, (_, index) => `${index + 1},"customer, ${index + 1}"`);
    const rows = await csv(`id,name\n${lines.join("\n")}\n`);

    expect(rows).toHaveLength(20_000);
    expect(rows[19_999]).toEqual({ id: "20000", name: "customer, 20000" });
  });
});

describe("CsvJsonImportParser: JSON", () => {
  it("an array of 2 objects → the objects, types kept", async () => {
    expect(
      await json('[{"id":1,"active":true,"tags":["a"],"price":null},{"id":2,"nested":{"x":1.5}}]'),
    ).toEqual([
      { id: 1, active: true, tags: ["a"], price: null },
      { id: 2, nested: { x: 1.5 } },
    ]);
  });

  it("[] → 0 rows; a BOM and surrounding white space are fine", async () => {
    expect(await json("[]")).toEqual([]);
    expect(await json('\uFEFF \n [ {"a": 1} ] \n')).toEqual([{ a: 1 }]);
  });

  it("a top-level object → top level is not an array", async () => {
    expect(problem(await failureOf(json(`{"name":"${MARKER}"}`)))).toEqual({
      row: null,
      reason: "top level is not an array",
    });
  });

  it.each([`[1]`, `[{"a":1},"${MARKER}"]`, `[{"a":1},null]`, `[{"a":1},[{"b":2}]]`])(
    "an item that is not an object → row N: not an object (%s)",
    async (text) => {
      const failure = await failureOf(json(text));
      expect(failure.reason).toBe("not an object");
      expect(failure.row).toBe(text === "[1]" ? 1 : 2);
    },
  );

  it("malformed JSON → not valid JSON, without the parser's message", async () => {
    expect(problem(await failureOf(json(`[{"name":"${MARKER}"`)))).toEqual({
      row: null,
      reason: "not valid JSON",
    });
    expect(problem(await failureOf(json(`[{${MARKER}: 1}]`)))).toEqual({
      row: null,
      reason: "not valid JSON",
    });
  });
});

describe("CsvJsonImportParser: both formats", () => {
  it.each(["csv", "json"] as const)("a 0-byte file → file is empty (%s)", async (format) => {
    expect(problem(await failureOf(parser.parse(new Uint8Array(0), format, signal())))).toEqual({
      row: null,
      reason: "file is empty",
    });
  });

  it.each(["csv", "json"] as const)("invalid UTF-8 → not valid UTF-8 (%s)", async (format) => {
    const latin1 = Uint8Array.from([0x61, 0x2c, 0x62, 0x0a, 0x63, 0x61, 0x66, 0xe9, 0x2c, 0x31, 0x0a]);
    expect(problem(await failureOf(parser.parse(latin1, format, signal())))).toEqual({
      row: null,
      reason: "not valid UTF-8",
    });
  });

  it.each(["csv", "json"] as const)("an aborted signal rejects with its reason (%s)", async (format) => {
    const controller = new AbortController();
    const reason = new Error("attempt timed out");
    controller.abort(reason);

    await expect(parser.parse(bytes('[{"a":1}]'), format, controller.signal)).rejects.toBe(reason);
  });

  it("an abort during a large CSV stops it with the signal's reason", async () => {
    const controller = new AbortController();
    const reason = new Error("attempt timed out");
    const lines = Array.from({ length: 200_000 }, (_, index) => `${index},value ${index}`);
    const parsing = parser.parse(bytes(`id,value\n${lines.join("\n")}\n`), "csv", controller.signal);

    setTimeout(() => controller.abort(reason), 5);

    await expect(parsing).rejects.toBe(reason);
  });
});
