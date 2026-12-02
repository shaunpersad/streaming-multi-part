import Searcher, { SearchResult } from './lib/Searcher.js';
import { toUint8Array } from './lib/bytes.js';

/**
 * Searches a stream of bytes for a given search value, and replaces it with a given replace value.
 *
 * Can search and replace strings or bytes.
 */
export default function replacerStream(searchValue: ArrayBufferView | string, replaceValue: ArrayBufferView | string) {
  const replace = typeof replaceValue === 'string'
    ? new TextEncoder().encode(replaceValue)
    : toUint8Array(replaceValue).slice();
  const searcher = new Searcher(searchValue);
  const toOutput = ({ found, data }: SearchResult) => (found ? replace.slice() : data);
  return new TransformStream<ArrayBufferView, Uint8Array>({
    transform(view, controller) {
      searcher.push(toUint8Array(view)).forEach((result) => controller.enqueue(toOutput(result)));
    },
    flush(controller) {
      searcher.end().forEach((result) => controller.enqueue(toOutput(result)));
    },
  });
}
