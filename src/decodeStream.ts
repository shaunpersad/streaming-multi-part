import MultipartDecoder, { MultipartDecoderOptions } from './lib/MultipartDecoder.js';
import { assertDecodableBoundary } from './lib/boundary.js';
import { ReadablePart } from './lib/parts.js';

export type DecodeStreamOptions = MultipartDecoderOptions;

export type DecodeStream = {
  readable: ReadableStream<ReadablePart>,
  writable: WritableStream<ArrayBufferView>,
};

/**
 * Creates a stream that you write multipart bytes to, and read parts from.
 *
 * Use it with `pipeThrough()`. Read each part's body before you read the next part:
 * the decoder only moves past a part once its body is consumed or cancelled.
 */
export default function decodeStream(boundary: string, options?: DecodeStreamOptions): DecodeStream {
  assertDecodableBoundary(boundary);
  const decoder = new MultipartDecoder(boundary, options);
  return {
    readable: decoder.parts.readable,
    writable: decoder.createWritable(),
  };
}
