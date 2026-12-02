import Searcher, { SearchResult } from './lib/Searcher.js';
import { toUint8Array } from './lib/bytes.js';

export type SearcherStreamChunk = SearchResult;

/**
 * Searches a stream of bytes for a given search value.
 *
 * Can search for a string or bytes. Emits unmatched data with `found: false` and each match with `found: true`.
 */
export default function searcherStream(searchValue: ArrayBufferView | string) {
  const searcher = new Searcher(searchValue);
  return new TransformStream<ArrayBufferView, SearcherStreamChunk>({
    transform(view, controller) {
      searcher.push(toUint8Array(view)).forEach((result) => controller.enqueue(result));
    },
    flush(controller) {
      searcher.end().forEach((result) => controller.enqueue(result));
    },
  });
}
