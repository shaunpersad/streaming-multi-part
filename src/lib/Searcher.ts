import { toUint8Array } from './bytes.js';

export type SearchResult = {
  data: Uint8Array,
  found: boolean,
};

/**
 * Finds every non-overlapping occurrence of a byte pattern in a sequence of chunks.
 *
 * Uses Knuth-Morris-Pratt matching, so a match that starts inside a failed partial match is still found.
 * Bytes that might begin a match are held back until the next chunk decides them, and `end()` releases them.
 */
export default class Searcher {
  protected readonly pattern: Uint8Array;

  protected readonly failure: number[];

  protected matched = 0;

  constructor(pattern: ArrayBufferView | string) {
    this.pattern = typeof pattern === 'string'
      ? new TextEncoder().encode(pattern)
      : toUint8Array(pattern).slice();
    if (this.pattern.length === 0) {
      throw new TypeError('The search value must not be empty.');
    }
    this.failure = Searcher.buildFailureTable(this.pattern);
  }

  /**
   * Returns the chunk split into unmatched data and matches, in order.
   *
   * Unmatched data comes out as views of the chunk, at most one per match, so input that keeps starting and failing a match
   * is not split into many small chunks. Bytes held from the previous chunk come out as a copy of the pattern's start.
   */
  push(chunk: Uint8Array): SearchResult[] {
    const results: SearchResult[] = [];
    // Positions count the held bytes first, then the chunk.
    const held = this.matched;
    let released = 0;
    for (let index = 0; index < chunk.length; index++) {
      this.advance(chunk[index]);
      if (this.matched === this.pattern.length) {
        const matchEnd = held + index + 1;
        this.release(chunk, held, released, matchEnd - this.pattern.length, results);
        results.push({ data: this.pattern.slice(), found: true });
        released = matchEnd;
        this.matched = 0;
      }
    }
    this.release(chunk, held, released, held + chunk.length - this.matched, results);
    return results;
  }

  /**
   * Releases any bytes held back as a possible partial match.
   */
  end(): SearchResult[] {
    const held = this.matched;
    this.matched = 0;
    return held > 0 ? [{ data: this.pattern.slice(0, held), found: false }] : [];
  }

  /**
   * Extends the current partial match with one byte, falling back through shorter matches until the byte fits.
   */
  protected advance(byte: number) {
    while (this.matched > 0 && this.pattern[this.matched] !== byte) {
      this.matched = this.failure[this.matched - 1];
    }
    if (this.pattern[this.matched] === byte) {
      this.matched++;
    }
  }

  /**
   * Adds the bytes from position `start` up to `end` as unmatched data.
   *
   * Positions below `held` are the bytes held from the previous chunk, which always equal the start of the pattern.
   */
  protected release(chunk: Uint8Array, held: number, start: number, end: number, results: SearchResult[]) {
    if (start < held && end > start) {
      results.push({ data: this.pattern.slice(start, Math.min(end, held)), found: false });
    }
    const from = Math.max(start, held) - held;
    const to = end - held;
    if (to > from) {
      results.push({ data: from === 0 && to === chunk.length ? chunk : chunk.subarray(from, to), found: false });
    }
  }

  protected static buildFailureTable(pattern: Uint8Array): number[] {
    const table = new Array<number>(pattern.length).fill(0);
    let length = 0;
    for (let index = 1; index < pattern.length; index++) {
      while (length > 0 && pattern[index] !== pattern[length]) {
        length = table[length - 1];
      }
      if (pattern[index] === pattern[length]) {
        length++;
      }
      table[index] = length;
    }
    return table;
  }
}
