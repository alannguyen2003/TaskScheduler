import { describe, expect, it } from "vitest";
import { LineTally, PreviewCollector } from "./text-summary.js";

// 004 T025: the streaming helpers behind FILE_READ's lineCount and preview (research R6).

function tally(...chunks: string[]): number {
  const lines = new LineTally();
  for (const chunk of chunks) lines.push(chunk);
  return lines.count();
}

function preview(limit: number, ...chunks: string[]): PreviewCollector {
  const collector = new PreviewCollector(limit);
  for (const chunk of chunks) collector.push(chunk);
  return collector;
}

describe("LineTally", () => {
  it.each([
    ["", 0],
    ["a", 1],
    ["a\n", 1],
    ["a\nb", 2],
    ["a\nb\n", 2],
    ["\n", 1],
    ["\n\n", 2],
    ["a\r\nb\r\n", 2],
    ["a\r\nb", 2],
    ["a\rb", 1],
    ["a\r", 1],
  ])("%j has %i lines", (text, expected) => {
    expect(tally(text)).toBe(expected);
  });

  it("gives the same count however the text is split into chunks", () => {
    const text = "first\r\nsecond\n\nfourth\rstill fourth\nlast";
    const expected = tally(text);
    expect(expected).toBe(5);
    for (let cut = 0; cut <= text.length; cut += 1) {
      expect(tally(text.slice(0, cut), text.slice(cut)), `cut at ${cut}`).toBe(expected);
    }
    expect(tally(...text.split(""))).toBe(expected);
  });

  it("ignores empty chunks, also after the last line break", () => {
    expect(tally("a\n", "")).toBe(1);
    expect(tally("", "", "")).toBe(0);
  });
});

describe("PreviewCollector", () => {
  it("keeps the first `limit` code points, not UTF-16 units", () => {
    // Each emoji is one code point and two UTF-16 units.
    const collector = preview(3, "😀😁😂🤣");

    expect(collector.value).toBe("😀😁😂");
    expect([...collector.value]).toHaveLength(3);
  });

  it("never splits a surrogate pair that arrives across two chunks", () => {
    const pair = "😀";
    const collector = preview(2, `a${pair[0]}`, `${pair[1]}b`);

    expect(collector.value).toBe(`a${pair}`);
  });

  it("becomes full exactly at the limit and ignores everything pushed afterwards", () => {
    const collector = new PreviewCollector(5);
    collector.push("abc");
    expect(collector.full).toBe(false);
    collector.push("de");
    expect(collector.full).toBe(true);
    collector.push("fgh");

    expect(collector.value).toBe("abcde");
  });

  it("keeps all of a text shorter than the limit", () => {
    const collector = preview(500, "line 1\n", "line 2");

    expect(collector.value).toBe("line 1\nline 2");
    expect(collector.full).toBe(false);
  });

  it("keeps whatever chunking the text arrives in", () => {
    const text = "héllo 😀 wörld";
    for (let cut = 0; cut <= text.length; cut += 1) {
      expect(preview(8, text.slice(0, cut), text.slice(cut)).value, `cut at ${cut}`).toBe("héllo 😀 ");
    }
  });

  it("refuses a limit that is not a positive integer", () => {
    expect(() => new PreviewCollector(0)).toThrow(RangeError);
    expect(() => new PreviewCollector(1.5)).toThrow(RangeError);
  });
});
