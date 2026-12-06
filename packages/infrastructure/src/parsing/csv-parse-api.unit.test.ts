// 004 T066 — the csv-parse 7 spike, kept: pins the csv-parse behaviour the import parser relies
// on (research R7), using csv-parse directly so it does not depend on our adapter.
import { CsvError, parse, type Options } from "csv-parse";
import { describe, expect, it } from "vitest";

/** The research R7 options. `record_delimiter` is explicit: see the mixed line ending case. */
const OPTIONS: Options = {
  bom: true,
  skip_empty_lines: true,
  relax_column_count: true,
  columns: false,
  record_delimiter: ["\r\n", "\n", "\r"],
};

/** Writes `chunks` one by one and collects the records through the async iterator. */
async function records(chunks: readonly string[], options: Options = OPTIONS): Promise<string[][]> {
  const parser = parse(options);
  // Written in a microtask, once the iterator below is consuming.
  const writing = Promise.resolve().then(() => {
    for (const chunk of chunks) parser.write(chunk);
    parser.end();
  });
  const out: string[][] = [];
  for await (const record of parser as AsyncIterable<string[]>) out.push(record);
  await writing;
  return out;
}

async function failureOf(chunks: readonly string[]): Promise<CsvError> {
  try {
    await records(chunks);
  } catch (error) {
    expect(error).toBeInstanceOf(CsvError);
    return error as CsvError;
  }
  throw new Error("expected csv-parse to fail");
}

describe("csv-parse 7, as the import parser uses it", () => {
  it("yields records through the async iterator over written chunks, even split mid-value", async () => {
    expect(await records(["na", "me,amount\nAn", ",1\nB", "inh,2\n"])).toEqual([
      ["name", "amount"],
      ["An", "1"],
      ["Binh", "2"],
    ]);
  });

  it("bom: a leading BOM is dropped", async () => {
    expect(await records(["\uFEFFa,b\n1,2\n"])).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("skip_empty_lines: blank lines yield nothing; a missing final break is fine", async () => {
    expect(await records(["a,b\r\n\r\n1,2\r\n\n3,4"])).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("without record_delimiter, the first line ending wins and a mixed file goes wrong", async () => {
    const { record_delimiter: _explicit, ...detecting } = OPTIONS;
    expect(await records(["a,b\r\n1,2\n3,4\r\n"], detecting)).toEqual([
      ["a", "b"],
      ["1", "2\n3", "4"],
    ]);
  });

  it("record_delimiter: CRLF, LF and CR in one file, even with CRLF split across chunks", async () => {
    expect(await records(["a,b\r", "\n1,2\n3,4\r5,6\r\n"])).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
      ["5", "6"],
    ]);
  });

  it("quoted values keep commas and line breaks; a doubled quote is one quote", async () => {
    expect(await records(['a,b\n"x, y","line1\nline2"\n"say ""hi""",z\n'])).toEqual([
      ["a", "b"],
      ["x, y", "line1\nline2"],
      ['say "hi"', "z"],
    ]);
  });

  it("relax_column_count: rows with too many or too few values are yielded as they are", async () => {
    expect(await records(["a,b\n1,2,3\n4\n"])).toEqual([["a", "b"], ["1", "2", "3"], ["4"]]);
  });

  it("an unclosed quote is CSV_QUOTE_NOT_CLOSED", async () => {
    expect((await failureOf(['a,b\n1,"never closed\n'])).code).toBe("CSV_QUOTE_NOT_CLOSED");
  });

  it("a quote inside an unquoted value is INVALID_OPENING_QUOTE; text after a closing quote is CSV_INVALID_CLOSING_QUOTE", async () => {
    expect((await failureOf(['a,b\n1,ab"c"d\n'])).code).toBe("INVALID_OPENING_QUOTE");
    expect((await failureOf(['a,b\n1,"ab"c\n'])).code).toBe("CSV_INVALID_CLOSING_QUOTE");
  });

  it("CsvError messages quote the input, so the adapter must discard them", async () => {
    const error = await failureOf(['a,b\n1,S3CRET"x"\n']);
    expect(error.message).toContain("S3CRET");
  });
});
