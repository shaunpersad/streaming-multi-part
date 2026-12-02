import MultipartEncoder from './lib/MultipartEncoder.js';
import { assertEncodableBoundary, formatParameterValue, randomBoundary } from './lib/boundary.js';
import { WritablePart } from './lib/parts.js';

export type EncodeStream = {
  readable: ReadableStream<Uint8Array>,
  writable: WritableStream<WritablePart>,
};

export type EncodedMultipart = {
  contentType: string,
  boundary: string,
  stream: EncodeStream,
};

/**
 * Creates a stream that you write parts to, and read multipart bytes from.
 *
 * The boundary defaults to a random one. A custom boundary must follow RFC 2046.
 */
export default function encoder(boundary = randomBoundary()): EncodedMultipart {
  assertEncodableBoundary(boundary);
  const multipartEncoder = new MultipartEncoder(boundary);
  return {
    contentType: `multipart/form-data; boundary=${formatParameterValue(boundary)}`,
    boundary,
    stream: {
      readable: multipartEncoder.output.readable,
      writable: multipartEncoder.createWritable(),
    },
  };
}
