// Streaming helpers for FILE_READ's summary (specs/004-task-handlers/research.md R6). Both take
// decoded text in chunks of any size, so the file is read once and never held in memory.

/**
 * Counts lines as `wc -l` would plus a final unterminated line: the number of `\n`, plus one
 * when the text is non-empty and does not end with `\n`. `\r\n` counts once; a lone `\r` is not a
 * line break. An empty text has 0 lines.
 */
export class LineTally {
  #breaks = 0;
  #sawText = false;
  #endsWithBreak = false;

  push(text: string): void {
    if (text.length === 0) return;
    this.#sawText = true;
    let from = text.indexOf("\n");
    while (from !== -1) {
      this.#breaks += 1;
      from = text.indexOf("\n", from + 1);
    }
    this.#endsWithBreak = text.endsWith("\n");
  }

  count(): number {
    return this.#breaks + (this.#sawText && !this.#endsWithBreak ? 1 : 0);
  }
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/**
 * Keeps the first `limit` Unicode code points of a text pushed in chunks. A surrogate pair split
 * across two chunks is joined before it is counted, so the preview never ends in half a pair.
 * Once `full`, further text is ignored, so callers can stop decoding for the preview.
 */
export class PreviewCollector {
  readonly limit: number;
  #kept = "";
  #count = 0;
  /** A high surrogate that ended the previous chunk, waiting for its pair. */
  #pending = "";

  constructor(limit: number) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError("limit must be a positive integer");
    this.limit = limit;
  }

  get full(): boolean {
    return this.#count >= this.limit;
  }

  push(text: string): void {
    if (this.full || text.length === 0) return;
    let input = this.#pending + text;
    this.#pending = "";
    if (isHighSurrogate(input.charCodeAt(input.length - 1))) {
      this.#pending = input.slice(-1);
      input = input.slice(0, -1);
    }
    for (const codePoint of input) {
      if (this.#count >= this.limit) break;
      this.#kept += codePoint;
      this.#count += 1;
    }
  }

  /** The preview so far; a trailing unpaired high surrogate is kept as is if there is room. */
  get value(): string {
    return this.#pending !== "" && !this.full ? this.#kept + this.#pending : this.#kept;
  }
}
