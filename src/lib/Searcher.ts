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
   */
  push(chunk: Uint8Array): SearchResult[] {
    const results: SearchResult[] = [];
    let runStart: number | null = null;

    for (let index = 0; index < chunk.length; index++) {
      const byte = chunk[index];
      this.fallBack(byte, results);
      if (this.pattern[this.matched] !== byte) {
        runStart ??= index;
        continue;
      }
      if (runStart !== null) {
        results.push({ data: chunk.subarray(runStart, index), found: false });
        runStart = null;
      }
      this.matched++;
      if (this.matched === this.pattern.length) {
        results.push({ data: this.pattern.slice(), found: true });
        this.matched = 0;
      }
    }

    if (runStart !== null) {
      results.push({ data: runStart === 0 ? chunk : chunk.subarray(runStart), found: false });
    }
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
   * Shrinks the current partial match until the byte can extend it, releasing the bytes that fall out.
   */
  protected fallBack(byte: number, results: SearchResult[]) {
    while (this.matched > 0 && this.pattern[this.matched] !== byte) {
      const fallback = this.failure[this.matched - 1];
      results.push({ data: this.pattern.slice(0, this.matched - fallback), found: false });
      this.matched = fallback;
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
