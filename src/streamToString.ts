import { toUint8Array } from './lib/bytes.js';

/**
 * Converts a stream of UTF-8 bytes to a string.
 *
 * Reads with a reader instead of `for await`, since some browsers can't iterate a ReadableStream.
 * Keeps a leading byte order mark, so the string holds the same text as the bytes.
 */
export default async function streamToString(stream: ReadableStream<ArrayBufferView>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  let str = '';
  for (let result = await reader.read(); !result.done; result = await reader.read()) {
    str += decoder.decode(toUint8Array(result.value), { stream: true });
  }
  return str + decoder.decode();
}
