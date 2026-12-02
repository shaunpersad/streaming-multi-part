/**
 * Converts a string to a stream of UTF-8 bytes.
 *
 * `chunkSize` sets the most bytes per chunk. It defaults to the whole string in one chunk.
 */
export default function stringToStream(str: string, chunkSize?: number): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(str);
  const size = chunkSize ?? Math.max(bytes.length, 1);
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError('The chunk size must be a positive integer.');
  }
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = bytes.subarray(offset, offset + size);
      offset += size;
      if (chunk.length > 0) controller.enqueue(chunk);
      if (offset >= bytes.length) controller.close();
    },
  });
}
